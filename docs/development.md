# 从源码运行 Quest Bridge

[首次安装](../README.md#第一次连接) · [Python SDK](../pc_receiver/README.md) · [连接排查](connection.md)

只改查看器或 Python 代码时，可以继续使用[发布版 APK](https://github.com/BotRunner64/quest-bridge/releases/latest)。以下命令均在仓库根目录运行。

## 查看器与接收器

在 Python 3.10 或更高版本的虚拟环境中安装源码。接收器启动后，在同一台电脑上打开 [Web Viewer](http://127.0.0.1:8765/)。

```sh
python -m pip install -e ./pc_receiver
quest-bridge-receiver --web
```

如果修改代码后看不到变化，运行 `python -c "import quest_bridge; print(quest_bridge.__file__)"`，确认路径指向本仓库的 `pc_receiver/src/quest_bridge`。在同一个环境重新启动接收器并刷新浏览器。

**看动作。** 镜头自动跟随人物。拖动旋转，滚轮缩放，双击复位。左侧标蓝，右侧标橙，地面网格每格 0.5 米。模型尺寸只是示意，缺失腿部关节时不会补画双腿。

**看数据。** 底部显示电脑接收追踪帧的频率和最近的收帧间隔。红柱表示两次收帧相隔超过 40 ms。要判断是采样间隔变化还是接收不均匀，可以对比[同一对帧的两个时间差](../pc_receiver/README.md#timing)。

**切换模型。** 打开[默认人偶](http://127.0.0.1:8765/)、[低多边形](http://127.0.0.1:8765/?model=facet)、[球关节骨架](http://127.0.0.1:8765/?model=rig) 或[线框](http://127.0.0.1:8765/?model=line)。没有 WebGL 2 时自动使用线框。切换模型只改变浏览器绘制方式，录制的数据相同。

## 构建头显应用

使用 [项目指定的 Unity 6000.3.29f1](../ProjectSettings/ProjectVersion.txt)，安装 Android Build Support，包含 SDK、NDK 和 OpenJDK。用 Unity Hub 打开仓库，切换到 Android 平台，选择 **Quest Bridge → Build Android APK**。

也可关闭编辑器后在终端构建。把 `Unity` 换成编辑器可执行文件的路径。

```sh
Unity -batchmode -nographics -quit -buildTarget Android -projectPath . -executeMethod QuestBuild.Build -logFile Builds.log
adb install -r Builds/quest-bridge.apk
```

[构建脚本](../Assets/Editor/QuestBuild.cs) 输出 ARM64、IL2CPP 的 `Builds/quest-bridge.apk`。应用包名为 `org.questbridge.client`。

> **佩戴前请留出活动空间。** 应用在彩色透视可见时请求隐藏系统边界提示。系统可能拒绝请求或恢复提示。视频窗口还会遮挡部分视野。

连接后，电脑地址和按键提示显示约 6 秒。按 **X**、**Y** 或已启用的 **A** 后，提示至少再显示 4 秒。提示收起时追踪仍在继续。断线、等待视频或所有通道关闭时，相关提示会保留。

## 验证改动

**电脑端**可以在没有头显的机器上运行测试。测试包括 UDP 分片重组和乱序处理、TCP 追踪、浏览器数据流、JSONL 录制，以及 WebRTC 协商和视频解码。运行环境需要允许本机套接字通信。

```sh
python -m pip install -e ./pc_receiver pytest
python -m pytest -q pc_receiver/tests
```

**Unity 端**可以在有图形设备的电脑上验证视频回传。关闭其他接收器，在第一个终端启动测试图。

```sh
quest-bridge-receiver --video test-pattern
```

在第二个终端运行以下命令，保留图形模式，让检查脚本自行退出。

```sh
Unity -batchmode -projectPath . -executeMethod QuestPlayModeCheck.Run -logFile PlayMode.log
```

[检查脚本](../Assets/Editor/QuestPlayModeCheck.cs) 等待 TCP 连通和至少 3 帧已解码视频。成功时 `PlayMode.log` 会记录 `Quest Bridge play mode received`，超时 60 秒则以状态码 1 退出。手部、身体追踪和透视效果仍需在头显上验证。

## 发布节奏

日常开发用 Git 提交记录进度，测试包在本地构建。等一批功能开发完成并通过验证后，再统一更新版本、打标签和发布。

- 同步更新 [Android 的 `bundleVersion`](../ProjectSettings/ProjectSettings.asset)、[Python 包版本](../pc_receiver/pyproject.toml) 和两份 README 的下载链接。递增 `AndroidBundleVersionCode`，头显握手会自动读取应用版本。
- 从同一次提交构建 APK 和 wheel，检查 APK 的版本与签名、wheel 的版本与网页资源。确认安装示例和双向测试可用后，将两个文件一起附到同一个 GitHub Release。
