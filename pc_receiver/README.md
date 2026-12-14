# Quest Bridge PC receiver

Read Meta Quest 3S poses and controller input in Python, record tracking to JSONL, or stream RGB frames back to the headset. The CLI and the Python SDK each start a receiver. **Stop the CLI before running a Python example on the same port.**

[Headset setup and two-way demo (中文)](https://github.com/BotRunner64/quest-bridge#第一次连接) · [Tracking](#receive-tracking) · [Recordings](#read-a-recording) · [Video](#send-video) · [Transport](#transport)

## Start a receiver

Use Python 3.10 or newer. From the repository root, run `python -m pip install -e ./pc_receiver`. Alternatively, install the [v0.4.0 wheel](https://github.com/BotRunner64/quest-bridge/releases/tag/v0.4.0) with `python -m pip install ./quest_bridge-0.4.0-py3-none-any.whl` from the download directory.

```sh
quest-bridge-receiver --web --video test-pattern
```

Open Quest Bridge on the headset on the same trusted LAN. Open [the viewer](http://127.0.0.1:8765/) on the receiver PC. Turn your head to check tracking in the browser. Look for a moving white bar in the headset to check video. Press **A** on the right controller to hide or restore the preview.

The viewer follows the person. Drag to rotate, scroll to zoom and double-click to reset. Switch between the default mannequin, [low-poly](http://127.0.0.1:8765/?model=facet), [joint rig](http://127.0.0.1:8765/?model=rig) and [line view](http://127.0.0.1:8765/?model=line) on localhost. Use `--web-port` to change the HTTP port.

## Receive tracking

This loop prints the head position and the right trigger value when a new snapshot arrives. Start the headset app within 30 seconds. Press Ctrl+C to stop.

```python
from quest_bridge import QuestBridge

with QuestBridge() as bridge:
    seq = None
    while True:
        frame = bridge.wait_frame(after_seq=seq, timeout=30)
        seq = frame.seq
        if frame.head is not None:
            print(seq, frame.head.position, frame.controllers.right.axis["trigger"])
```

Choose a read method based on what should happen if your code is slower than the headset.

| Need | Use | Behavior |
| --- | --- | --- |
| Poll from a render loop | `bridge.latest_frame()` | Returns immediately. Can return the same frame twice, or `None` before the first frame |
| Wait for a change | `bridge.wait_frame(after_seq=seq, timeout=30)` | Returns the newest frame with a greater sequence number. Intermediate frames can be skipped. Raises `TimeoutError` after 30 seconds |
| Inspect a short history | `bridge.recent_frames()` | Returns a tuple from oldest to newest, up to `history_size` frames (default 120) |
| Save every received snapshot | CLI `--record` or `QuestBridge(on_raw_tracking=callback)` | The callback runs on the receiver thread. Queue expensive work elsewhere |

Without `after_seq`, `wait_frame()` can return the frame you just read. If input stops, the latest frame stays in memory. Check `bridge.connected` and `bridge.stats().latest_frame_age_s` before reusing it.

### Pose validity

All poses share a right-handed OpenXR tracking space. Positions are in metres, with +X right, +Y up and −Z forward. The app requests a floor origin. Each row of a joint array is `[x, y, z, qx, qy, qz, qw]`.

| Field | Data | Check before use |
| --- | --- | --- |
| `frame.head` | `Pose` with `position`, `rotation` and combined `array` | May be `None` |
| `frame.controllers.left`, `.right` | `pose`, `axis` (x, y, grip, trigger), `buttons` (axisClick, primaryButton, secondaryButton, menuButton) | `pose` may be `None`. Missing axes and buttons default to zero and false |
| `frame.left_hand`, `frame.right_hand` | `joints` (26, 7), `radii`, `status`, `joint_names`. Palm is row 0, wrist is row 1 | Check `active` and each joint's status. The Quest app sends 3 for a valid pose and 0 otherwise |
| `frame.body` | `joints` (24, 7), `joint_names`, `joint_parents` | `active` can be true with missing legs. Unavailable rows contain all zeroes |

For example, a wrist at the tracking origin can have a valid rotation. Check the quaternion before using a body joint. Checking whether the position is nonzero would reject that wrist.

```python
def left_wrist_position(frame):
    body = frame.body
    wrist = body.joints[body.joint_names.index("Left_Wrist")]
    if body.active and wrist[3:].any():
        return wrist[:3]
    return None
```

### Timing

Compare two snapshots from the same app session in the order received.

| Quantity | Expression | What it measures |
| --- | --- | --- |
| Sample interval (ms) | `(b.timestamp_ns - a.timestamp_ns) / 1e6` | Time between the two samples on the headset's app clock |
| Arrival interval (ms) | `(b.receive_time_s - a.receive_time_s) * 1000` | Time between arrivals on the PC's monotonic clock |

For example, suppose two samples were taken 14 ms apart but arrived 50 ms apart. The source timestamps show that the extra gap arose after sampling. They cannot tell you how long either frame took to reach the PC. The clocks have independent origins, so subtracting one clock from the other cannot measure one-way latency.

`frame.seq` counts snapshots accepted by the receiver. A gap in your loop can mean the loop skipped frames. The CLI's `drops` counts evictions from the history buffer as it fills, even on a lossless connection. Neither value measures network packet loss.

## Read a recording

Run `quest-bridge-receiver --record` for a timestamped file under `quest_bridge_recordings/`. For the example below, run the following command and press Ctrl+C after moving your head. **An explicit filename overwrites any existing file at that path.**

```sh
quest-bridge-receiver --web --record recordings/session.jsonl
```

The first line contains metadata. Each subsequent line stores a recording sequence number, the PC wall-clock time `recorded_at_ns` and a raw tracking `payload`. Video is excluded. This example rebuilds the same `QuestFrame` objects used above and prints elapsed recording time alongside each valid head position.

```python
import json
from quest_bridge import QuestFrame

with open("recordings/session.jsonl", encoding="utf-8") as stream:
    start_ns = json.loads(next(stream))["started_at_ns"]
    for line in stream:
        row = json.loads(line)
        elapsed_s = (row["recorded_at_ns"] - start_ns) / 1e9
        frame = QuestFrame.from_tracking_payload(
            row["payload"], seq=row["seq"], receive_time_s=elapsed_s
        )
        if frame.head is not None:
            print(f"{elapsed_s:.3f}", frame.head.position)
```

Here `receive_time_s` is relative to the start of the file. JSONL preserves the headset timestamp but does not store the live PC monotonic clock.

## Send video

Pass `video="frames"` to send RGB arrays. This example displays a solid green image until you press Enter.

```python
import numpy as np
from quest_bridge import QuestBridge

with QuestBridge(video="frames") as bridge:
    rgb = np.zeros((360, 640, 3), dtype=np.uint8)
    rgb[:, :, 1] = 180
    bridge.push_video_frame(rgb)
    input("Streaming green. Press Enter to stop. ")
```

`push_video_frame` copies a NumPy `uint8` array shaped `(height, width, 3)`. The sender outputs black until the first push, then reuses the latest image until you replace it. Convert OpenCV BGR images to RGB first. Use `bridge.set_video_enabled(False)` to stop the preview and `True` to request it again.

For a live source, choose one row. The camera options replace `--video test-pattern`. Run the MuJoCo example from a source checkout and supply your own XML file and camera name.

| Source | Install separately | Run |
| --- | --- | --- |
| [Webcam](https://github.com/BotRunner64/quest-bridge/blob/main/pc_receiver/examples/opencv_camera.py) | `opencv-python` | `quest-bridge-receiver --camera webcam --camera-device 0` |
| [RealSense color](https://github.com/BotRunner64/quest-bridge/blob/main/pc_receiver/examples/realsense_camera.py) | A compatible `pyrealsense2` build | `quest-bridge-receiver --camera realsense` |
| [MuJoCo](https://github.com/BotRunner64/quest-bridge/blob/main/pc_receiver/examples/mujoco_camera.py) | `mujoco` | `python pc_receiver/examples/mujoco_camera.py model.xml --camera front` |

## Transport

The PC advertises on UDP 29888. A headset connects to TCP 63901 for control and WebRTC signaling. Wireless clients negotiate UDP tracking on the same port number. Loopback and legacy clients use TCP tracking. A new connection replaces the previous client. See [connection diagnostics and USB setup (中文)](https://github.com/BotRunner64/quest-bridge/blob/main/docs/connection.md).

Each UDP snapshot is an independently compressed raw DEFLATE stream of UTF-8 JSON. Each datagram is at most 1,200 bytes, including a 22-byte little-endian header (`<16sIBB`) containing the session token, a uint32 sequence, a zero-based uint8 fragment index and a uint8 fragment count. The receiver accepts up to 32 fragments and 65,536 decompressed bytes per snapshot. Once a newer snapshot is complete, delayed fragments of older snapshots are discarded.
