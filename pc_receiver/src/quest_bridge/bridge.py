"""Public in-process Quest bridge SDK entrypoint."""

from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass
from typing import Any, Callable, Literal

import numpy as np

from .frame_store import FrameStore
from .frames import QuestFrame
from .runtime import QuestBridgeRuntime
from .webrtc_sender import ExternalVideoFrameSource

VideoSource = Literal["frames", "test-pattern"]

log = logging.getLogger("quest_bridge.bridge")


@dataclass(frozen=True)
class QuestBridgeStats:
    connected: bool
    device_sn: str
    frame_count: int
    latest_seq: int
    fps: float
    latest_frame_age_s: float | None
    latest_latency_s: float | None
    dropped_ring_frames: int
    video_enabled: bool
    video_running: bool
    video_source: str | None
    tracking_transport: str | None = None


class QuestBridge:
    """In-process receiver for Quest tracking and optional PC video preview."""

    def __init__(
        self,
        *,
        host: str = "0.0.0.0",
        port: int = 63901,
        discovery: bool = True,
        advertise_ip: str | None = None,
        video: VideoSource | str | None = None,
        video_enabled: bool | None = None,
        print_tracking: bool = False,
        history_size: int = 120,
        start_timeout: float = 10.0,
        on_raw_tracking: Callable[[dict[str, Any]], None] | None = None,
    ):
        self.host = host
        self.port = int(port)
        self.discovery = bool(discovery)
        self.advertise_ip = advertise_ip
        self.video = _normalize_video_source(video)
        self.video_enabled = self.video is not None if video_enabled is None else bool(video_enabled)
        if self.video_enabled and self.video is None:
            raise ValueError("video_enabled=True requires video='frames' or video='test-pattern'")
        self.print_tracking = print_tracking
        self.start_timeout = float(start_timeout)
        self._frame_store = FrameStore(history_size=history_size)
        self._video_frame_source = ExternalVideoFrameSource() if self.video == "frames" else None
        self._on_raw_tracking = on_raw_tracking
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._runtime: QuestBridgeRuntime | None = None
        self._started_event = threading.Event()
        self._startup_error: BaseException | None = None

    def __enter__(self) -> "QuestBridge":
        self.start()
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        self.close()

    @property
    def connected(self) -> bool:
        runtime = self._runtime
        return False if runtime is None else runtime.status().connected

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._started_event = threading.Event()
            self._startup_error = None
            self._thread = threading.Thread(
                target=self._run_thread,
                name="quest_bridge_runtime",
                daemon=True,
            )
            self._thread.start()

        if not self._started_event.wait(timeout=max(self.start_timeout, 0.0)):
            self.close()
            raise TimeoutError("Quest bridge runtime did not start before timeout")
        if self._startup_error is not None:
            raise RuntimeError("Quest bridge runtime failed to start") from self._startup_error

    def close(self) -> None:
        with self._lock:
            loop = self._loop
            runtime = self._runtime
            thread = self._thread

        if runtime is not None:
            if loop is not None and loop.is_running():
                loop.call_soon_threadsafe(runtime.request_stop)
            else:
                runtime.request_stop()
        if thread is not None:
            if thread is threading.current_thread():
                log.warning("Quest bridge close requested from runtime thread; stop scheduled without join")
            else:
                thread.join(timeout=5.0)
                if thread.is_alive():
                    log.warning("Quest bridge runtime thread did not stop within timeout")

        with self._lock:
            if self._thread is thread and (thread is None or not thread.is_alive()):
                self._thread = None

    def wait_frame(self, timeout: float | None = None, *, after_seq: int | None = None) -> QuestFrame:
        return self._frame_store.wait_frame(timeout=timeout, after_seq=after_seq)

    def latest_frame(self) -> QuestFrame | None:
        return self._frame_store.latest_frame()

    def recent_frames(self) -> tuple[QuestFrame, ...]:
        return self._frame_store.recent_frames()

    def push_video_frame(self, frame: np.ndarray) -> int:
        if self._video_frame_source is None:
            raise RuntimeError('push_video_frame() requires QuestBridge(video="frames")')
        return self._video_frame_source.push(frame)

    def set_video_enabled(self, enabled: bool) -> None:
        enabled = bool(enabled)
        if enabled and self.video is None:
            raise RuntimeError("set_video_enabled(True) requires a configured video source")
        self.video_enabled = enabled

        runtime = self._runtime
        loop = self._loop
        if runtime is None or loop is None or not loop.is_running():
            return

        coro = runtime.set_video_enabled(enabled)
        if self._thread is threading.current_thread():
            loop.create_task(coro)
            return

        future = asyncio.run_coroutine_threadsafe(coro, loop)
        future.result()

    def stats(self) -> QuestBridgeStats:
        frame_stats = self._frame_store.stats()
        runtime = self._runtime
        status = None if runtime is None else runtime.status()
        return QuestBridgeStats(
            connected=False if status is None else status.connected,
            device_sn="" if status is None else status.device_sn,
            frame_count=frame_stats.frame_count,
            latest_seq=frame_stats.latest_seq,
            fps=frame_stats.fps,
            latest_frame_age_s=frame_stats.latest_frame_age_s,
            latest_latency_s=frame_stats.latest_latency_s,
            dropped_ring_frames=frame_stats.dropped_ring_frames,
            video_enabled=self.video_enabled if status is None else status.video_enabled,
            video_running=False if status is None else status.video_running,
            video_source=self.video if status is None else status.video_source,
            tracking_transport=status.tracking_transport if status else None,
        )

    def _run_thread(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        runtime = QuestBridgeRuntime(
            host=self.host,
            port=self.port,
            discovery=self.discovery,
            advertise_ip=self.advertise_ip,
            video=self.video,
            video_enabled=self.video_enabled,
            video_frame_source=self._video_frame_source,
            frame_store=self._frame_store,
            print_tracking=self.print_tracking,
            on_raw_tracking=self._on_raw_tracking,
            on_started=self._started_event.set,
        )

        with self._lock:
            self._loop = loop
            self._runtime = runtime

        try:
            loop.run_until_complete(runtime.run())
        except BaseException as exc:
            self._startup_error = exc
            self._started_event.set()
            log.exception("Quest bridge runtime failed")
        finally:
            _cancel_pending_tasks(loop)
            with self._lock:
                if self._runtime is runtime:
                    self._runtime = None
                if self._loop is loop:
                    self._loop = None
                if self._thread is threading.current_thread():
                    self._thread = None
            loop.close()


def _normalize_video_source(video: str | None) -> str | None:
    if video in (None, "", "disabled"):
        return None
    if video not in ("frames", "test-pattern"):
        raise ValueError(f"unsupported video source: {video!r}")
    return video


def _cancel_pending_tasks(loop: asyncio.AbstractEventLoop) -> None:
    pending = [task for task in asyncio.all_tasks(loop) if not task.done()]
    if pending:
        for task in pending:
            task.cancel()
        loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
    loop.run_until_complete(loop.shutdown_asyncgens())
    loop.run_until_complete(loop.shutdown_default_executor())
