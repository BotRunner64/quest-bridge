# 连接排查与 USB 调试

[返回首次连接](../README.md#第一次连接) · [指定电脑地址](#指定电脑地址) · [通过-usb-测试追踪](#通过-usb-测试追踪)

停止原接收器，用下面的命令让终端每秒打印一次状态。

```sh
quest-bridge-receiver --web --video test-pattern --status-interval 1
```

**先看 `connected`，再看 `seq` 是否增长，最后看头显里的白条是否移动。** 三项分别检查控制连接、追踪数据和视频。哪一步停住，就从对应的一行开始查。

| 看到的现象 | 下一步 |
| --- | --- |
| 终端报 `Address already in use` | 停掉占用默认端口的另一个接收器或 Python 脚本。只有网页端口冲突时，加 `--web-port 8766` 并访问 [新地址](http://127.0.0.1:8766/) |
| 浏览器连不上，终端已经打印 `Web Viewer` | 在运行接收器的电脑上打开终端打印的地址。网页只监听本机，头显不需要打开网页 |
| `connected=0`，头显一直等连接 | 确认应用已打开，两端在同一局域网且允许设备互访。有多张网卡时[指定电脑地址](#指定电脑地址) |
| `connected=1`，但 `seq` 停住，`age` 为 `n/a` 或持续变大 | TCP 已连通。若头显显示 UDP，检查电脑能否收到 UDP 63901。首个完整快照到达时会打印 `receiving UDP tracking`。可用 [USB](#通过-usb-测试追踪) 对照 |
| `seq` 增长，网页却没有姿态 | 用左手柄 **X** 选到 Head，若为 off，按 **Y** 开启。加 `--print-tracking` 重启接收器，查看每帧摘要里有没有 `head=`。发布版网页还要检查图层和暂停状态 |
| 网页动作正常，头显没有测试图 | `video=disabled` 时加上 `--video test-pattern` 重启。已启用时，用右手柄 **A** 检查预览开关。若一直等待视频，检查两端能否通过 WebRTC 协商的 UDP 端口互访 |
| 测试图能动，换成自己的程序后黑屏或画面静止 | `video="frames"` 在第一次推帧前发送黑帧，随后重复最近一帧。确认程序持续调用 `push_video_frame`，检查[图像格式](../pc_receiver/README.md#send-video) |

仅在可信网络运行。接收器一次服务一台头显，新客户端连入会替换旧连接。

## 哪些端口需要互通

| 用途 | 默认方向 | 如何验证 |
| --- | --- | --- |
| 自动发现 | 电脑广播 → 头显 UDP 29888 | 头显显示电脑地址。手动指定 IP 可以跳过广播 |
| 控制与视频信令 | 头显发起 → 电脑 TCP 63901 | 终端出现 `connected=1` |
| 无线追踪 | 头显 → 电脑 UDP 63901 | 终端出现 `receiving UDP tracking`，随后 `seq` 持续增长 |
| 视频 | 电脑 → 头显，WebRTC 通过 ICE 协商媒体端口 | 头显看到移动的白条 |
| 查看器 | 本机浏览器 → 127.0.0.1 TCP 8765 | 打开 [Web Viewer](http://127.0.0.1:8765/) |

`--tcp-port` 会同时改变控制和追踪的端口号。头显通过 TCP 协商追踪方式。回环地址或不支持 UDP 协商的旧版使用 TCP。**协商成功后，即使防火墙拦截 UDP，头显也不会因为电脑收不到快照而自动切回 TCP。**

## 指定电脑地址

下文假设电脑在头显所在局域网的 IPv4 是 `192.168.1.20`。请换成自己的地址。

**广播选错网卡时**，停止原接收器，用下面的命令告诉头显应该连接哪个 IP。头显仍需收到广播。

```sh
quest-bridge-receiver --advertise-ip 192.168.1.20 --web --video test-pattern
```

**广播无法到达时**，保持接收器运行，通过 USB 连接头显并允许调试。在另一个终端执行下面的命令。它会重启头显应用，这次直接连接指定 IP。追踪和视频仍走局域网。

```sh
adb shell am start -S -n org.questbridge.client/com.unity3d.player.UnityPlayerGameActivity --es bridge_host 192.168.1.20 --ei bridge_port 63901
```

如果这次 `seq` 开始增长，说明头显能通过指定地址连接电脑，可以集中检查广播和网卡选择。

## 通过 USB 测试追踪

要分辨问题出在无线网络还是采集程序，可以让头显通过 ADB 连接电脑。先停掉旧接收器，在第一个终端运行以下命令。

```sh
quest-bridge-receiver --no-discovery --web
```

保持 USB 连接，在第二个终端设置端口映射并重启头显应用。

```sh
adb reverse tcp:63901 tcp:63901
adb shell am start -S -n org.questbridge.client/com.unity3d.player.UnityPlayerGameActivity --es bridge_host 127.0.0.1 --ei bridge_port 63901
```

头显应显示 TCP。转动头部，检查[浏览器里的姿态](http://127.0.0.1:8765/)和终端的 `seq`。这一步只验证追踪，ADB 的 TCP 映射没有覆盖 WebRTC 媒体端口。

测试结束后执行 `adb reverse --remove tcp:63901`。要恢复自动发现，去掉 `--no-discovery` 重启接收器，完全退出头显应用后从应用库重新打开。
