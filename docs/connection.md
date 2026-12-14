# Connection troubleshooting and USB debugging

[First connection](../README.md#first-connection) · [Specify the PC address](#specify-the-pc-address) · [Test tracking over USB](#test-tracking-over-usb)

Stop any running receiver. Start a new one that prints its status every second.

```sh
quest-bridge-receiver --web --video test-pattern --status-interval 1
```

**Check `connected` first, then watch whether `seq` increases, then look for the moving white bar in the headset.** These checks cover the control connection, tracking and video in that order. Start with the first check that fails.

| What you see | What to try |
| --- | --- |
| The terminal reports `Address already in use` | Stop any receiver or Python script using the same port. If only the viewer port is busy, add `--web-port 8766` and open [the new address](http://127.0.0.1:8766/) |
| The terminal prints `Web Viewer`, but the page won't load | Open the printed address on the PC running the receiver. The viewer only listens on localhost |
| `connected=0` and the headset keeps waiting | Open the headset app and check that both devices can reach each other on the same LAN. If the PC has multiple network interfaces, [specify the PC address](#specify-the-pc-address) |
| `connected=1`, but `seq` stays fixed and `age` reads `n/a` or keeps rising | TCP is working. If the headset shows UDP, check inbound UDP port 63901 on the PC. The first complete snapshot triggers the log message `receiving UDP tracking`. Compare with [USB tracking](#test-tracking-over-usb) |
| `seq` increases, but the viewer shows no pose | Press **X** on the left controller to select Head. If it's off, press **Y**. Restart the receiver with `--print-tracking` and look for `head=` in the frame summaries |
| The browser shows motion, but the headset shows no test pattern | If the status reads `video=disabled`, restart with `--video test-pattern`. Otherwise, check the preview toggle with **A** on the right controller. If video stays pending, check that both devices can exchange traffic on the UDP ports negotiated by WebRTC |
| The test pattern moves, but your program shows a black or frozen image | With `video="frames"`, the sender outputs black until the first push, then repeats the latest frame. Check that your program keeps calling `push_video_frame` with the [expected image format](../pc_receiver/README.md#send-video) |

Use Quest Bridge on a trusted network. The receiver serves one headset at a time. A new client replaces the current connection.

## Ports and traffic

| Purpose | Default direction and port | How to verify |
| --- | --- | --- |
| Discovery | PC broadcast → headset, UDP 29888 | The headset shows the PC address. You can bypass discovery by passing an IP to the headset |
| Control and video signaling | Headset → PC, TCP 63901 | The terminal shows `connected=1` |
| Wireless tracking | Headset → PC, UDP 63901 | The terminal logs `receiving UDP tracking` and `seq` keeps increasing |
| Video | PC → headset, media ports negotiated by WebRTC using ICE | The white bar moves in the headset |
| Viewer | Local browser → 127.0.0.1, TCP 8765 | Open [Web Viewer](http://127.0.0.1:8765/) |

`--tcp-port` changes the port number for both control and tracking. The headset negotiates the tracking transport over TCP. Loopback connections and older versions without UDP negotiation use TCP for tracking. **Once the headset switches to UDP, it stays on UDP for that session even if a firewall blocks every tracking packet.**

## Specify the PC address

Replace `192.168.1.20` with the PC's IPv4 address on the headset's LAN.

**If discovery advertises the wrong address**, stop the receiver and restart it with the correct IP. The headset still needs to receive the broadcast.

```sh
quest-bridge-receiver --advertise-ip 192.168.1.20 --web --video test-pattern
```

**If broadcasts don't reach the headset**, leave the receiver running, connect the headset over USB and allow debugging. Run the command below in a second terminal. It restarts the headset app with the PC address supplied directly. Tracking and video still travel over the LAN.

```sh
adb shell am start -S -n org.questbridge.client/com.unity3d.player.UnityPlayerGameActivity --es bridge_host 192.168.1.20 --ei bridge_port 63901
```

If `seq` now increases, the headset can reach the PC at that address. Focus on broadcast delivery and network interface selection.

## Test tracking over USB

Use ADB to test tracking independently of Wi-Fi. Stop the previous receiver and run this command in the first terminal.

```sh
quest-bridge-receiver --no-discovery --web
```

Keep the USB cable connected. In the second terminal, map the headset's TCP port to the PC and restart the app.

```sh
adb reverse tcp:63901 tcp:63901
adb shell am start -S -n org.questbridge.client/com.unity3d.player.UnityPlayerGameActivity --es bridge_host 127.0.0.1 --ei bridge_port 63901
```

The headset should show TCP. Turn your head and check the [browser view](http://127.0.0.1:8765/) and `seq` in the terminal. This test covers tracking only. The ADB mapping handles TCP traffic and leaves WebRTC media ports untouched.

When you're done, run `adb reverse --remove tcp:63901`. To restore discovery, restart the receiver without `--no-discovery`, fully quit the headset app and reopen it from the app library.
