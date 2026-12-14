# Develop Quest Bridge from source

[First connection](../README.md#first-connection) · [Python SDK](../pc_receiver/README.md) · [Troubleshooting](connection.md)

Quest Bridge is in development. Use Git commits to track changes and build test packages locally. Run the commands below from the repository root.

## Viewer and receiver

Install the receiver in a virtual environment with Python 3.10 or newer. Once the receiver starts, open [Web Viewer](http://127.0.0.1:8765/) on the same PC.

```sh
python -m pip install -e ./pc_receiver
quest-bridge-receiver --web
```

If your changes don't appear, run `python -c "import quest_bridge; print(quest_bridge.__file__)"`. The path should point inside `pc_receiver/src/quest_bridge` in this checkout. Restart the receiver in the same environment and refresh the browser.

**Inspect motion.** The camera follows the wearer. Drag to rotate, scroll to zoom and double-click to reset. Blue marks the wearer's left side and orange marks the right. Each floor grid square is 0.5 metres across. The mannequin's proportions are approximate. If leg joints are missing, the viewer leaves out the legs.

**Read the timing chart.** The footer shows how often the PC receives tracking frames and the gaps between recent arrivals. A red bar indicates a gap longer than 40 ms. To distinguish changes in sampling from uneven delivery, compare [the sample and arrival intervals](../pc_receiver/README.md#timing) for the same pair of frames.

**Switch models.** Open the [default mannequin](http://127.0.0.1:8765/), [low-poly model](http://127.0.0.1:8765/?model=facet), [joint rig](http://127.0.0.1:8765/?model=rig) or [line view](http://127.0.0.1:8765/?model=line). The viewer falls back to lines when WebGL 2 is unavailable. Switching models changes only the browser rendering. Recorded joint data stays the same.

## Build the headset app

Install [Unity 6000.3.29f1](../ProjectSettings/ProjectVersion.txt) with Android Build Support, including the SDK, NDK and OpenJDK. Open the repository in Unity Hub, switch to Android and choose **Quest Bridge → Build Android APK**.

For a command-line build, close the editor and replace `Unity` with the path to the editor executable.

```sh
Unity -batchmode -nographics -quit -buildTarget Android -projectPath . -executeMethod QuestBuild.Build -logFile Builds.log
```

The [build script](../Assets/Editor/QuestBuild.cs) uses IL2CPP to build an ARM64 APK at `Builds/quest-bridge.apk`. The package name is `org.questbridge.client`. Enable developer mode, connect the headset over USB, allow debugging and run `adb install -r Builds/quest-bridge.apk`.

> **Clear space around you before putting on the headset.** The app requests that the system hide boundary prompts while color passthrough is visible. The system may deny the request or restore the prompts. The video window also obscures part of your view.

The headset displays the PC address and button hints for about 6 seconds after connecting. Pressing **X**, **Y** or **A** (when video is enabled) keeps the hints visible for at least another 4 seconds. Tracking continues after the hints disappear. The headset keeps status messages visible when disconnected, waiting for video or running with all tracking channels off.

## Test your changes

### PC receiver

You can run these tests without a headset. They cover UDP fragment reassembly and out-of-order delivery, TCP tracking, browser streaming, JSONL recording, WebRTC negotiation and video decoding. The test environment must allow local socket connections.

```sh
python -m pip install -e ./pc_receiver pytest
python -m pytest -q pc_receiver/tests
```

### Unity video playback

Use a PC with a graphics device. Stop any other receivers and start the test pattern in the first terminal.

```sh
quest-bridge-receiver --video test-pattern
```

Run the following command in a second terminal. Keep graphics enabled and let the check exit on its own.

```sh
Unity -batchmode -projectPath . -executeMethod QuestPlayModeCheck.Run -logFile PlayMode.log
```

The [Play Mode check](../Assets/Editor/QuestPlayModeCheck.cs) waits for a TCP connection and at least 3 decoded video frames. On success, `PlayMode.log` contains `Quest Bridge play mode received`. The check exits with status 1 if it times out after 60 seconds. Use the headset to verify hand tracking, body tracking and passthrough.
