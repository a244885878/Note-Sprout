# 音芽桌面客户端

当前提供 macOS 本地试用版和 Windows 构建入口。共用[演奏室](../src/)与曲库界面，桌面版单独构建，使用独立的本机曲库。进度见[第一阶段验收记录](../../../docs/交付/Electron第一阶段验收.md)和[钢琴对照实测](../../../docs/交付/Electron钢琴对照.md)。

## 在仓库根目录运行

使用[项目指定的 Node.js 与 pnpm](../../../package.json) 执行 `pnpm install --frozen-lockfile`。桌面开发还需要 CMake 3.20 以上和 C++17 编译器。macOS 使用 Xcode Command Line Tools，Windows 使用 Visual Studio 的 C++ 桌面开发工具。可通过环境变量 `CMAKE` 指定可执行文件。

| 命令                                              | 用途                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `pnpm dev:desktop`                                | 编译主进程、preload 和原生模块，以独立的本机 Vite 服务启动开发窗口 |
| `pnpm build:desktop`                              | 按当前系统和架构生成应用，成功后再替换上一次的本地成品             |
| `pnpm start:desktop`                              | 启动上一次生成的应用                                               |
| `pnpm start:desktop --web-audio`                  | 用相同的桌面界面对照 Web Audio                                     |
| `pnpm test:native`                                | 编译并离线测试 C++ 音频核心                                        |
| `pnpm test:desktop`                               | 后台静音验收已构建的桌面应用，使用隔离的临时曲库                   |
| `pnpm build:web` 后执行 `pnpm test:desktop --web` | 用本机 Chrome 无头静音回归生产网页                                 |

首次编译获取 [miniaudio 0.11.23](https://github.com/mackron/miniaudio/blob/0.11.23/miniaudio.h) 并校验 SHA-256，头文件缓存于 `native/dist/miniaudio.h`。该文件末尾列出 Public Domain 与 MIT No Attribution 两种许可。首次启动开发窗口或打包还需要本机平台的 Electron 运行时。网页开发和网页构建无需启动 Electron 或编译 C++。

macOS 产物为 `apps/desktop/electron/dist/音芽.app`，仅做本机临时签名。Windows 目标为 `apps/desktop/electron/dist/音芽/音芽.exe`，需保留同目录的依赖。当前阶段不提供发行安装包、开发者签名或公证。

自动验收窗口始终隐藏。测试进程在启动和恢复设备时都将自身的原生输出流静音，同时关闭测试页面的媒体声音。混音峰值与声部计数采集于静音之前。测试不会更改系统音量或正常使用的音芽曲库。

## 试用

- 应用图标来自[音芽标志](../src/assets/sprout.svg)。Windows 无菜单栏。macOS 保留「音芽」「编辑」「窗口」，用于退出、复制粘贴、全屏等系统操作。导入和演奏仍在窗口内。
- 窗口标题显示当前音频路径。默认尝试原生输出，启动失败时自动使用 Web Audio。原生模式下，在演奏区域按住空格可延音。失焦或隐藏窗口会收音，回来后手动继续。
- 在「我的曲库 → 添加曲子」中，可同时选一份音芽 JSON 曲谱（至多 4 MB）、对应的去人声 WAV（22.05 kHz、双声道、16 位 PCM，至多 6 分钟）和一份可选歌词。请自行确认伴奏内容。应用沿用已有曲谱和逐音时间，不重新分轨。曲库保存在应用本机数据目录的 IndexedDB 中，请另存好原文件。
- 验收本机素材时，可向 `pnpm test:desktop` 按顺序传入一对或多对曲谱和 WAV 路径。测试结束时删除临时用户目录。个人谱、伴奏和歌词不进入公开包。

## 钢琴对照

1. 打开「我的曲库 → 钢琴对照」，选曲和起点。每次最多准备 12 秒，按原调、原速播放。
2. 点「播放」，在 A、B 之间切换。选用带音芽 WAV 的曲目时，可以打开「加入伴奏」复听同一段。切换只改变钢琴声部。
3. 两版都试听后，选择偏好或「听不出区别」再查看版本。点「重新打乱」可再来一轮。选择结果只在本次窗口内显示，不回写曲库。

可运行 `pnpm test:desktop --compare` 单独检查这套交互。

## 实现边界

[主进程](host/main.ts)只加载受信的本地页面，启用上下文隔离和沙箱，关闭页面 Node 集成。[preload](host/preload.ts) 只转发演奏命令、PCM、时钟、中断与有长度限制的试听请求。独立的转谱工具窗口没有这组接口。

[桌面音频适配](renderer/audio.ts)通过 Node-API 接入[音频核心](../../../native/core/)。原速原调的标准伴奏和琴声共用 48 kHz 帧时钟。移调、保调变速或其他格式的伴奏仍由原有媒体处理器播放。第一阶段复用现有音源，专业钢琴与识谱模型按[后续计划](../../../docs/交付/客户端原生音频计划.md)单独验证。
