<p align="center">
  <img src="docs/images/quest-bridge-demo.gif" alt="左侧为佩戴 Quest 3S 的真人动作，右侧为 Web Viewer 同步显示的追踪姿态">
</p>

# Quest Bridge

把 Meta Quest 3S 的追踪数据实时传给电脑，并在头显中查看电脑推送的 RGB 视频。Quest 端是 Unity / OpenXR 的 Android 应用，电脑端提供 Python SDK、命令行接收器、JSONL 录制和本地浏览器三维追踪视图。两端通过局域网自动发现，视频使用 WebRTC。

v0.2.0 在局域网上使用 UDP 实时传输追踪快照。USB 调试连接和旧版收发端使用 TCP 传输追踪。

## 在 Quest 3S 上运行

1. 在头显上启用开发者模式。通过 USB 连接电脑，在头显内允许 USB 调试。
2. 从 [v0.3.0 下载页](https://github.com/BotRunner64/quest-bridge/releases/tag/v0.3.0) 下载配套的 v0.2.0 APK 和 v0.3.0 Python wheel，在下载目录执行以下命令。

   ```sh
   adb devices -l
   adb install -r quest-bridge.apk
   python -m pip install quest_bridge-0.3.0-py3-none-any.whl
   quest-bridge-receiver --video test-pattern --web
   ```

3. 让头显与电脑接入同一局域网，从头显应用库的「未知来源」打开 **Quest Bridge**。连接成功后头显面板显示电脑地址，在电脑浏览器打开 http://127.0.0.1:8765/ 查看追踪姿态，头显内出现电脑发回的测试图。只接收追踪时运行 `quest-bridge-receiver` 即可。
4. 左手柄 **X** 选择头部、手柄、双手或身体，**Y** 切换所选数据的发送。电脑启用视频后，右手柄 **A** 切换预览。要采集手部关节，在头显系统中启用手部追踪，然后放下手柄。

从当前源码构建的头显应用会在连接后显示约 6 秒的地址和按键提示。按下 **X**、**Y** 或可用的 **A** 会再次显示提示，最后一次操作后至少保留 4 秒。提示隐藏后追踪继续运行。断线、等待视频或全部追踪通道关闭时，面板会保留相关提示。视频按原比例显示，提示位于画面下方。

当前源码构建的 Android 应用启用了 OpenXR 的 **Meta Quest: Boundary Visibility** 和 **Suppress Visibility**。彩色透视可见时，应用会自动请求隐藏边界。Quest 系统可以拒绝请求或恢复提示。此设置只作用于 Quest Bridge。请在无障碍物的空间使用，尤其要留意 PC 视频窗口遮挡的区域。

## PC Web Viewer

启动接收器时带上 `--web`，然后在本机打开 [http://127.0.0.1:8765/](http://127.0.0.1:8765/)，`--web-port` 可更改端口。没有可用姿态时，页面中央只显示当前状态。默认使用哑光人偶，手腕和脚踝用蓝色标记左侧、橙色标记右侧。地面网格间距为 0.5 米。视角自动跟随人物并保持全身在画面内。拖动旋转、滚轮缩放，双击复位。底部显示接收帧率和近期收帧间隔，超过 40 ms 的间隔标为红色。

也可直接打开 [低多边形](http://127.0.0.1:8765/?model=facet)、[球关节骨架](http://127.0.0.1:8765/?model=rig) 或 [线框](http://127.0.0.1:8765/?model=line)。浏览器无法使用 WebGL 2 时会自动切换到线框。模型外形用于观察动作，身体尺寸为示意值，缺少腿部追踪时不会补画双腿。

## 可用信号

| 信号 | 内容 |
| --- | --- |
| 头显 | 头部位置、旋转 |
| Touch Plus 手柄 | 左右握柄位姿、摇杆、摇杆按下、扳机、握力及主副键，菜单键取决于系统是否向应用提供 |
| 双手 | 每手 26 个 OpenXR 关节，含位姿有效标志和可用半径 |
| 身体 | 通过 Meta 身体追踪扩展采集，映射为 SDK 的 24 个关节槽位；运行时提供全身扩展时请求腿部估计，其他情况下请求上身 |
| 电脑视频 | 测试图、应用推送的 RGB 帧，或可选的 OpenCV、RealSense 和 MuJoCo 数据源 |

位姿使用同一 OpenXR 跟踪空间，右手系、米、四元数 `xyzw`，静止面朝前方时前向为 -Z。应用请求地面原点。头显时间戳是应用启动后的单调纳秒时间。读取位姿前检查有效性，身体缺失的关节保留空槽。PICO Motion Tracker 属于参考项目的专有硬件，本项目通过 Quest 运行时获取身体数据。

## 电脑端二次开发

从仓库根目录运行：

```sh
python -m pip install -e ./pc_receiver
quest-bridge-receiver --record recordings/session.jsonl
```

```python
from quest_bridge import QuestBridge

with QuestBridge() as bridge:
    frame = bridge.wait_frame(timeout=30)
    if frame.head is not None:
        print(frame.head.position, frame.head.rotation)
    print(frame.controllers.right.buttons, frame.left_hand.active)
```

视频推帧、相机示例和录制说明见 [PC 接口文档](pc_receiver/README.md)。

## 网络与 USB 调试

自动发现使用 UDP 29888。默认情况下，电脑在同一个端口号 63901 上接收 TCP 控制和 UDP 追踪。局域网防火墙需允许这两种协议。头显会通过 TCP 协商无线追踪，每个会话使用单一追踪通道。新版接收器收到首个完整 UDP 帧时会记录 `receiving UDP tracking`。头显以回环地址连接时使用 TCP，可通过 ADB 转发。WebRTC 媒体在两端通过 ICE 协商 UDP 端口。协议用于可信局域网，接收器会接受新连接并替换旧客户端。多网卡环境可指定 `quest-bridge-receiver --advertise-ip <电脑的局域网IPv4>`。若发现失败，检查无线客户端隔离和电脑防火墙。

可以在 USB 调试连接中指定电脑地址，跳过广播：

```sh
adb shell am start -S -n org.questbridge.client/com.unity3d.player.UnityPlayerGameActivity --es bridge_host 192.168.1.20 --ei bridge_port 63901
```

将示例 IP 换为电脑的局域网地址。只测试追踪时，也可以先执行 `adb reverse tcp:63901 tcp:63901`，再把上面的 IP 换成 `127.0.0.1`，在电脑上运行 `quest-bridge-receiver --no-discovery`。WebRTC 视频需要头显与电脑之间的可达媒体路径。

## 构建与测试

使用 Unity **6000.3.29f1**，安装 Android Build Support 及其 SDK、NDK 和 OpenJDK。用 Unity Hub 打开仓库，切换至 Android 后选择 **Quest Bridge → Build Android APK**。也可以在仓库根目录运行以下命令，将 `Unity` 替换为编辑器可执行文件的路径。

```sh
Unity -batchmode -nographics -quit -buildTarget Android -projectPath . -executeMethod QuestBuild.Build -logFile Builds.log
python -m pip install -e ./pc_receiver pytest
python -m pytest -q pc_receiver/tests
```

APK 输出为 `Builds/quest-bridge.apk`，采用 IL2CPP 和 ARM64。测试套件包含真实 UDP/TCP 追踪和 WebRTC 协商与解码的本机回环测试。使用 Unity 编辑器检查媒体链路时，先启动带 `--video test-pattern` 的接收器，再运行 `Unity -batchmode -projectPath . -executeMethod QuestPlayModeCheck.Run -logFile PlayMode.log`。此检查需要图形设备，收到三帧已解码视频后自动退出。

项目移植自 [Pico-Bridge](https://github.com/BotRunner64/pico-bridge)，保留其网络封包、接收器 API 结构和 WebRTC 信令。来源和授权见 [NOTICE](NOTICE) 与 [LICENSE](LICENSE)。
