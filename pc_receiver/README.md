# Quest Bridge PC receiver

Install the wheel from the project's GitHub release or run `python -m pip install -e ./pc_receiver` in the source checkout. The CLI and Python API accept TCP control and UDP tracking on the same port (63901 by default). Wireless v0.2 clients negotiate a session token over TCP. Each UDP datagram is at most 1200 bytes and carries a 16-byte token, little-endian uint32 sequence, zero-based uint8 fragment index, uint8 fragment count and part of a raw DEFLATE stream containing one UTF-8 JSON pose snapshot. Only complete, newer snapshots reach the SDK. USB loopback and legacy clients send tracking on TCP. Discovery uses UDP port 29888.

```sh
quest-bridge-receiver --video test-pattern --web
quest-bridge-receiver --record recordings/session.jsonl
quest-bridge-receiver --help
```

Open http://127.0.0.1:8765/ on the receiver PC when using `--web`. Use `--web-port` to choose another local port. The browser pulls the newest pose on each display tick. The default matte mannequin uses blue wrist and ankle bands on the left and orange bands on the right. The camera follows the person and keeps the whole body in frame; drag to rotate, scroll to zoom, double-click to reset the view. When no pose is available, a single message explains the current state. During tracking the footer shows the receive rate and recent frame intervals, marking gaps over 40 ms in red.

Append `?model=facet` for a low-poly figure, `?model=rig` for a ball-joint skeleton or `?model=line` for the line view. The viewer falls back to the line view when WebGL 2 is unavailable. Model surfaces illustrate the pose. Their dimensions are approximate and do not affect the recorded joints.

The JSONL file starts with recording metadata, followed by one raw tracking payload per line. Lines include a receiver sequence number and a PC wall-clock timestamp.

## Receive tracking

```python
from quest_bridge import QuestBridge

with QuestBridge() as bridge:
    frame = bridge.wait_frame(timeout=30)
    while True:
        if frame.head is not None:
            print(frame.head.position, frame.controllers.right.axis)
        frame = bridge.wait_frame(after_seq=frame.seq, timeout=5)
```

`latest_frame()` is non-blocking. `wait_frame()` raises `TimeoutError` on timeout. Frames carry metres and xyzw quaternions in right-handed OpenXR tracking space. Head and controller poses can be `None`. Each hand provides a (26, 7) joint array, with palm first and wrist second. Check `active` and the per-joint `status` before using it. The (24, 7) body array follows `frame.body.joint_names`. Unavailable joint slots contain zeroes, including a zero quaternion. The headset supplies app-relative timestamps in nanoseconds. PC and headset clocks are independent.

## Send video to the headset

```python
import numpy as np
from quest_bridge import QuestBridge

with QuestBridge(video="frames") as bridge:
    rgb = np.zeros((480, 640, 3), dtype=np.uint8)
    rgb[:, :, 1] = 180
    bridge.push_video_frame(rgb)
    input("Streaming green frame. Press Enter to stop. ")
```

Push successive RGB arrays to update the image. The sender retains the latest frame. `set_video_enabled(False)` stops the preview, and `set_video_enabled(True)` asks the headset to resume.

For a webcam install `opencv-python` and run `quest-bridge-receiver --camera webcam --camera-device 0`. For RealSense install a compatible `pyrealsense2` build and use `--camera realsense`. The [examples directory](https://github.com/BotRunner64/quest-bridge/tree/main/pc_receiver/examples) includes both sources and a MuJoCo renderer.
