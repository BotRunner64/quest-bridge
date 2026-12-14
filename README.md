# Quest Bridge

Quest Bridge 把 **Meta Quest 3S 追踪到的动作传给 Python**，也能把 **Python 生成的画面送回头显**。只想采集动作时，运行一条命令就能在浏览器里看姿态，同时把数据存成 JSONL。

![左侧是佩戴 Quest 3S 的人，右侧是电脑根据同一段追踪数据绘制的动作](docs/images/quest-bridge-demo.gif)

左侧是实际动作，右侧是电脑用关节数据画出的人偶。想复现这个跟随视角，选下面的**源码版电脑端**即可，头显可以沿用发布版 APK。

[安装与连接](#第一次连接) · [录制动作](#录制动作) · [Python 双向示例](#用右手扳机控制头显中的进度条) · [连接排查与 USB 调试](docs/connection.md) · [构建与测试](docs/development.md)

## 第一次连接

准备好 Python 3.10 或更高版本、`adb` 和一根 USB 数据线。让电脑和头显接入同一可信局域网。首次安装 APK 需要 USB，之后可以拔线使用。

### 1. 在头显上安装应用

[v0.3.0 发布页](https://github.com/BotRunner64/quest-bridge/releases/tag/v0.3.0) 配套的是 **v0.2.0 APK** 和 **v0.3.0 电脑端**。头显已安装这个 APK 就可以跳过此步。

在 Quest 上开启开发者模式，用 USB 连接电脑并在头显内允许调试。下载 [quest-bridge.apk](https://github.com/BotRunner64/quest-bridge/releases/download/v0.3.0/quest-bridge.apk)，在下载目录运行以下命令。设备状态应为 `device`，安装完成会显示 `Success`。

```sh
adb devices -l
adb install -r quest-bridge.apk
```

### 2. 在电脑上选一种安装方式

**源码版 · 跟随人偶**　[下载并解压源码](https://github.com/BotRunner64/quest-bridge/archive/refs/heads/main.zip) 或使用已有的仓库，在包含 `pc_receiver` 的目录中运行以下命令。电脑端无需安装 Unity。

```sh
python -m pip install -e ./pc_receiver
```

**发布版 · 分层骨架**　可以暂停画面、切换正面和俯视。下载 [Python wheel](https://github.com/BotRunner64/quest-bridge/releases/download/v0.3.0/quest_bridge-0.3.0-py3-none-any.whl)，在下载目录运行以下命令。

```sh
python -m pip install ./quest_bridge-0.3.0-py3-none-any.whl
```

### 3. 做一次双向测试

在刚才安装的 Python 环境中启动接收器，保持终端运行。测试图由程序生成，无需摄像头。

```sh
quest-bridge-receiver --web --video test-pattern
```

在头显应用库的「未知来源」中打开 **Quest Bridge**。头显会自动发现电脑并显示连接地址。在运行接收器的电脑上打开 [Web Viewer](http://127.0.0.1:8765/)。

- **头显 → 电脑**　转头或抬起手柄，浏览器里的姿态应随之变化。
- **电脑 → 头显**　头显里应看到彩色渐变图和移动的白条。按右手柄 **A** 隐藏画面，再按一次恢复。浏览器里的动作仍会更新。

只有一边正常时，按[已经看到的现象排查](docs/connection.md)。只看动作可以去掉 `--video test-pattern`，只收数据可以再去掉 `--web`。

## 录制动作

按 **Ctrl+C** 停止上一个接收器，然后运行下方命令。开始时终端会打印文件路径，结束时再按 **Ctrl+C** 查看录到的帧数。

```sh
quest-bridge-receiver --web --record
```

文件默认保存在 `quest_bridge_recordings/`，按开始时间命名。JSONL 记录电脑收到的追踪数据，不含视频。**要停止采集某类动作，在头显上关掉对应通道。** 发布版网页的图层开关和暂停按钮只影响显示。

左手柄 **X** 循环选择通道，**Y** 开关当前通道。四个通道启动时默认全开。

| 头显面板 | Python 中能读到什么 | 采集时留意 |
| --- | --- | --- |
| Head | `frame.head` 的位置和旋转 | 失去追踪时为 `None` |
| Controllers | `frame.controllers.left` 和 `.right` 的位姿、摇杆、扳机、握力和按键 | 位姿可能为 `None`，菜单键取决于系统 |
| Hands | `frame.left_hand` 和 `frame.right_hand`，每手 26 个关节 | 先在系统中启用手部追踪，放下手柄，检查每个关节的有效性 |
| Body | `frame.body` 的 24 个关节槽位 | 腿部由 Quest 运行时估计。只有上身数据时，腿部槽位保留为零 |

位姿使用 OpenXR 右手坐标系，位置单位为米，旋转四元数按 `xyzw` 排列。[用 Python 读回 JSONL](pc_receiver/README.md#read-a-recording) 时可以复用实时处理代码，无需再连接头显。

## 用右手扳机控制头显中的进度条

先停止命令行接收器，下面的脚本会监听同一个端口。将代码保存为 `trigger_bar.py`，运行 `python trigger_bar.py`。保持 **Controllers** 开启，扣动右手柄扳机，头显里的绿色条会随按压深度伸长，松手后缩回。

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

`after_seq` 让循环等待更新的姿态。把绘制进度条的几行换成相机或仿真渲染代码，仍然用 `push_video_frame` 发送 RGB 图像。现成示例有 [OpenCV](pc_receiver/examples/opencv_camera.py)、[RealSense](pc_receiver/examples/realsense_camera.py) 和 [MuJoCo](pc_receiver/examples/mujoco_camera.py)。

更多用法见 [Python SDK 与录制格式（英文）](pc_receiver/README.md)。修改头显应用或切换人偶模型见[源码版指南](docs/development.md)。

---

Quest Bridge 移植自 [Pico-Bridge](https://github.com/BotRunner64/pico-bridge)，沿用其网络封包、接收器 API 结构和 WebRTC 信令。身体数据来自 Quest 运行时。来源与许可见 [NOTICE](NOTICE) 和 [LICENSE](LICENSE)。
