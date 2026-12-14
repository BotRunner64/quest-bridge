# Quest Bridge

Stream motion from a **Meta Quest 3S to Python** and send **RGB video from Python back to the headset**. To capture motion, one command starts a live 3D view in your browser and records tracking data to JSONL.

![A person wearing a Quest 3S on the left and a mannequin following the same movements on the right](docs/images/quest-bridge-demo.gif)

The PC draws the mannequin from the joint positions it receives. The camera follows the wearer. Blue marks the wearer's left side and orange marks the right.

[First connection](#first-connection) · [Record motion](#record-motion) · [Two-way Python example](#control-a-bar-in-the-headset-with-the-right-trigger) · [Troubleshooting and USB](docs/connection.md) · [Build and test](docs/development.md)

## First connection

Quest Bridge is in development. Build the headset app and install the receiver from the same checkout. Run the commands below from the repository root.

Use Python 3.10 or newer and connect the PC and headset to the same trusted LAN. You'll need `adb` and a USB data cable to install the APK. You can unplug the cable afterwards.

### 1. Install the headset app

Open the project in Unity **6000.3.29f1**, switch to Android and choose **Quest Bridge → Build Android APK**. See [Build the headset app](docs/development.md#build-the-headset-app) for the required Unity modules and the command-line build.

Enable developer mode on the Quest, connect it over USB and allow USB debugging in the headset. Check that the first command lists the headset as `device`. The second should print `Success`.

```sh
adb devices -l
adb install -r Builds/quest-bridge.apk
```

### 2. Install the PC receiver

Run this command in a Python virtual environment. If you only change the PC code, you can keep using the same APK.

```sh
python -m pip install -e ./pc_receiver
```

### 3. Test both directions

Start the receiver in the same environment and leave the terminal open. The receiver generates the test pattern, so you don't need a camera.

```sh
quest-bridge-receiver --web --video test-pattern
```

> **Clear space around you before putting on the headset.** The app requests that the system hide boundary prompts while color passthrough is active. The video window also obscures part of your view.

Open **Quest Bridge** under **Unknown Sources** in the headset's app library. The headset discovers the PC automatically and briefly shows its address. Tracking continues when the message disappears. Open [Web Viewer](http://127.0.0.1:8765/) on the PC running the receiver.

- **Headset → PC** — Turn your head or lift a controller. The pose in the browser should move with you.
- **PC → headset** — Look for a white bar moving across a color gradient. Press **A** on the right controller to hide the preview and press it again to bring it back. Tracking should keep updating in the browser.

If only one direction works, [troubleshoot by symptom](docs/connection.md). Omit `--video test-pattern` for tracking alone. Omit `--web` as well to run without the browser view.

## Record motion

Stop the previous receiver with **Ctrl+C** and run the command below. The terminal prints the file path at startup. Press **Ctrl+C** again to finish and see how many frames you recorded.

```sh
quest-bridge-receiver --web --record
```

The receiver names each file by its start time and saves it under `quest_bridge_recordings/`. The JSONL file contains the tracking snapshots the PC received. Video is excluded.

**Choose what to record on the headset.** Press **X** on the left controller to cycle through channels and **Y** to toggle the selected channel. All four start enabled.

| Channel | Python data | What to check |
| --- | --- | --- |
| Head | Position and rotation in `frame.head` | The pose is `None` when tracking is lost |
| Controllers | Pose, thumbstick, trigger, grip and buttons in `frame.controllers.left` and `frame.controllers.right` | A pose can be `None`. The system may reserve the menu button |
| Hands | 26 joints per hand in `frame.left_hand` and `frame.right_hand` | Enable hand tracking in system settings, put down the controllers and check each joint's status |
| Body | 24 joint slots in `frame.body` | The Quest runtime estimates leg poses. When only upper-body tracking is available, leg rows contain zeroes |

Poses use right-handed OpenXR coordinates, positions in metres and quaternions in `xyzw` order. [Read a recording in Python](pc_receiver/README.md#read-a-recording) to reuse your tracking code without connecting the headset.

## Control a bar in the headset with the right trigger

Stop the CLI receiver first. This script listens on the same port. Save it as `trigger_bar.py` and run `python trigger_bar.py` with **Controllers** enabled. Squeeze the right trigger to extend the green bar in the headset. Release it to shrink the bar.

```python
import numpy as np
from quest_bridge import QuestBridge

with QuestBridge(video="frames") as bridge:
    rgb = np.empty((360, 640, 3), dtype=np.uint8)
    seq = None
    while True:
        frame = bridge.wait_frame(after_seq=seq)
        seq = frame.seq
        trigger = frame.controllers.right.axis["trigger"]
        width = round(560 * trigger)
        rgb[:] = (20, 25, 35)
        rgb[150:210, 40:600] = (55, 65, 80)
        rgb[150:210, 40:40 + width] = (50, 210, 140)
        bridge.push_video_frame(rgb)
```

`after_seq` makes the loop wait for a newer snapshot. To show a camera feed or a simulation, replace the lines that draw the bar and keep sending RGB images with `push_video_frame`. See the [OpenCV](pc_receiver/examples/opencv_camera.py), [RealSense](pc_receiver/examples/realsense_camera.py) and [MuJoCo](pc_receiver/examples/mujoco_camera.py) examples.

The [Python SDK guide](pc_receiver/README.md) covers frame validity, timing and recording formats. The [development guide](docs/development.md) covers viewer models, frame intervals and headset builds.

---

Quest Bridge adapts the packet format, receiver API and WebRTC signaling from [Pico-Bridge](https://github.com/BotRunner64/pico-bridge). The Quest runtime supplies body tracking. See [NOTICE](NOTICE) and [LICENSE](LICENSE) for attribution and licensing.
