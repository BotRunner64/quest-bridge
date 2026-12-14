import asyncio
import time
from types import SimpleNamespace

import aiohttp
from aiohttp.test_utils import unused_port

from quest_bridge.frames import QuestFrame
from quest_bridge.web_viewer import start_viewer


def test_browser_receives_latest_pose_and_clears_stale_scene():
    async def check():
        stats = SimpleNamespace(connected=True, tracking_transport="UDP", latest_frame_age_s=0.01,
                                latest_seq=5, fps=72.0)
        frame = QuestFrame.from_tracking_payload({"Head":{"pose":"1,2,3,0,0,0,1"}},
                                                   seq=5, receive_time_s=time.monotonic())
        bridge = SimpleNamespace(stats=lambda: stats, latest_frame=lambda: frame,
                                 recent_frames=lambda: (frame,))
        port = unused_port()
        url = f"http://127.0.0.1:{port}"
        runner = await start_viewer(bridge, port)
        try:
            async with aiohttp.ClientSession() as client:
                for path in ("/", "/viewer.css", "/viewer.js", "/scene.js", "/models.js"):
                    async with client.get(url + path) as response:
                        assert response.status == 200
                async with client.get(url + "/stream", headers={"Origin": "http://elsewhere"}) as response:
                    assert response.status == 403
                async with client.ws_connect(url + "/stream", origin=url) as ws:
                    assert len((await ws.receive_json())["parents"]) == 24
                    await ws.send_str("next")
                    first = await ws.receive_json()
                    assert first["scene"]["head"] == [1,2,3,0,0,0,1]
                    assert first["state"] == "live" and first["transport"] == "UDP"
                    await ws.send_str("next")
                    assert "scene" not in await ws.receive_json()
                    stats.latest_frame_age_s = 2
                    await ws.send_str("next")
                    assert (await ws.receive_json())["state"] == "waiting"
                    stats.connected = False
                    await ws.send_str("next")
                    assert (await ws.receive_json())["state"] == "offline"
        finally:
            await runner.cleanup()
    asyncio.run(check())
