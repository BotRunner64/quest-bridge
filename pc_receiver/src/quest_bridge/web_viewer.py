"""Loopback-only tracking viewer. Browsers pull the newest pose at display cadence."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

from aiohttp import WSMsgType, web

from .bridge import QuestBridge
from .frames import BODY_JOINT_PARENTS, QuestFrame

ASSETS = Path(__file__).with_name("web")


def _scene(frame: QuestFrame) -> dict:
    def pose(value):
        return value.array.tolist() if value is not None else None

    def joints(group):
        if not group.active:
            return []
        return [joint[:3].tolist() if joint[3:].any() else None for joint in group.joints]

    controllers = (frame.controllers.left, frame.controllers.right)
    return {
        "head": pose(frame.head),
        "controllers": [pose(device.pose) for device in controllers],
        "inputs": [{"axis": device.axis, "pressed": [key for key, on in device.buttons.items() if on]}
                   for device in controllers],
        "hands": [joints(frame.left_hand), joints(frame.right_hand)],
        "body": joints(frame.body),
    }


async def start_viewer(bridge: QuestBridge, port: int) -> web.AppRunner:
    sockets: set[web.WebSocketResponse] = set()

    @web.middleware
    async def local_only(request, handler):
        if request.url.host not in {"127.0.0.1", "localhost"}:
            raise web.HTTPForbidden()
        return await handler(request)

    app = web.Application(middlewares=[local_only])

    async def asset(request):
        name = request.match_info.get("name", "index.html")
        if name not in {"index.html", "viewer.css", "viewer.js", "scene.js"}:
            raise web.HTTPNotFound()
        return web.FileResponse(ASSETS / name, headers={"Cache-Control": "no-cache"})

    async def stream(request):
        if request.headers.get("Origin") != f"http://{request.host}":
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(max_msg_size=64, heartbeat=20)
        await ws.prepare(request)
        sockets.add(ws)
        last_seq = None
        next_metrics = 0.0
        try:
            await ws.send_json({"parents": BODY_JOINT_PARENTS.tolist()})
            async for message in ws:
                if message.type != WSMsgType.TEXT or message.data != "next":
                    break
                stats = bridge.stats()
                frame = bridge.latest_frame()
                age = stats.latest_frame_age_s
                live = stats.connected and stats.tracking_transport is not None and age is not None and age < 0.75
                update = {"state": "live" if live else "waiting" if stats.connected else "offline",
                          "transport": stats.tracking_transport, "seq": stats.latest_seq}
                if live and frame is not None and frame.seq != last_seq:
                    update["scene"] = _scene(frame)
                    update["seq"] = last_seq = frame.seq
                if not live:
                    last_seq = None
                now = time.monotonic()
                if now >= next_metrics:
                    recent = bridge.recent_frames() if live else ()
                    gaps = [round((b.receive_time_s - a.receive_time_s) * 1000, 1)
                            for a, b in zip(recent, recent[1:])]
                    update["metrics"] = {"hz": round(stats.fps, 1) if live else None,
                                         "gaps": gaps, "age": round(age * 1000) if live else None}
                    next_metrics = now + 0.25
                await ws.send_json(update)
        except (ConnectionError, asyncio.TimeoutError):
            pass
        finally:
            sockets.discard(ws)
            await ws.close()
        return ws

    async def shutdown(_app):
        await asyncio.gather(*(ws.close() for ws in tuple(sockets)))

    app.on_shutdown.append(shutdown)
    app.router.add_get("/", asset)
    app.router.add_get("/stream", stream)
    app.router.add_get("/{name}", asset)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", port).start()
    except BaseException:
        await runner.cleanup()
        raise
    return runner
