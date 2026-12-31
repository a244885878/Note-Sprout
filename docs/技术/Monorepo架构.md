# Monorepo 架构

[文档首页](../README.md) · [跨端协议](曲谱与跨端协议.md) · [交付计划](../交付/开发顺序与验收.md)

## 两个应用工程，三个产品形态

静态 Web 已在 `v1.1.0` 暂时封版。[客户端原生音频计划](../交付/客户端原生音频计划.md)先安排 Electron，再由 Flutter 复用 C++ 音频核心。两端独立构建，本地分析、演奏和保存无需服务端。

| 形态 | 工程和运行环境 | 分工与听感目标 |
| --- | --- | --- |
| Web · 当前 | `apps/desktop/src`，React、TypeScript、Vite、SCSS、Ant Design、Web Audio | 在浏览器直接导入、听、练、弹、唱。优先保证逐音还原与可弹性，目标 8 分 |
| Electron · 原型 | `apps/desktop/electron`，Windows 和 macOS，与网页共用 React 页面 | 原生音频已接入，后续用独立进程承载耗时分析和导出，按实测选用本地模型与音源，目标 10 分 |
| Flutter · 规划 | `apps/mobile`，一个工程覆盖 iPhone、iPad、Android 手机和平板 | 横屏优先。手机放大琴键、精简谱面，平板兼顾完整谱面与多指演奏。按设备性能选择本地模型，目标 10 分 |

上述分数是用户对导入歌曲的体验目标。分别验证乐队主旋律与弹唱伴奏。更换运行平台后的音质、延迟和稳定性都需实机验证。

### 一次分析，多端使用

1. Web 或 Electron 在本机把用户有权使用的歌曲转为主旋律谱与弹唱谱。保留实际起止、表情、节拍和歌词时序，区分自动谱和手工修订。
2. 用户主动选择要携带的歌词及伴奏，导出[离线曲谱包](曲谱与跨端协议.md)。手机或平板校验后直接使用已生成的演奏结果，不要求再次分轨、下载大模型或访问桌面程序。
3. 先统一文件格式、时间单位、版本兼容和回放样例。网页已通过 WebAssembly 自动运行 C++ 人声复核，失败时可选备用桌面工具。Electron 与 Flutter 计划随应用分发通过验证的原生能力，TypeScript 和 Dart 按同一套样例验收。
4. 云端曲库单独立项。未来可用服务器和数据库存储用户曲库，需先定义账号、授权、删除、容量与离线修订冲突的处理方式。当前无后端工程、账号或上传路径，曲谱包不依赖云服务。

## 建议目录

当前已接入 `apps/desktop` 和 `packages/music-theory`。桌面应用用 Vite 构建网页，琴面、音频和跟谱逻辑位于 `apps/desktop/src/piano/`，谱面位于 `apps/desktop/src/score/`。[Electron](../../apps/desktop/electron/)已接入桌面原生音频，`apps/mobile/` 先保留接入说明。下方其余目录随功能落地逐步增加。

```text
Note-Sprout/
├── apps/
│   ├── desktop/            网页与 Electron 共用的桌面工程
│   │   ├── src/            React 组件与 SCSS 按功能归类
│   │   └── electron/       主进程、preload、音频适配与打包
│   └── mobile/             Flutter 手机与平板，iOS、iPadOS、Android
├── packages/               TypeScript 工作区
│   ├── music-theory/       音高、音程、节拍与和弦
│   ├── player/             导入与播放计划、练习判定、输入映射
│   ├── audio-engine/       Web Audio 实现与桌面原生引擎调用接口
│   ├── instruments/        网页合成器、拨弦等乐器实现
│   └── ui/                 可复用的 Web 控件、键帽与提示
├── native/                 人声复核、音频核心、设备输出与 Node-API 绑定
├── shared/                 跨语言共享的版本化数据
│   ├── protocols/          读写规则和兼容策略
│   ├── schemas/            JSON Schema
│   ├── instruments/        乐器标识、音域和合成参数定义
│   ├── songs/              可公开的原创示范曲谱
│   ├── design-tokens/      颜色、字号、间距和动画参数
│   └── test-fixtures/      输入、预期音符、时间点和错误样例
├── docs/                   本目录
├── package.json
├── pnpm-workspace.yaml
└── pnpm-lock.yaml
```

正式音源和私人曲库优先放在仓库外的应用数据目录。禁止构建脚本扫描整个开发机或将个人资源写到 `shared/`。详见[本地资源约定](本地资源与开源边界.md)。

### 两套工具链

[根目录 pnpm 工作区](https://pnpm.io/pnpm-workspace_yaml)只纳入有 Node 项目的目录。当前按下面的路径匹配。

```yaml
packages:
  - apps/desktop
  - packages/*
```

- Web 与 Electron 共用根 `pnpm-lock.yaml`。`pnpm build:web` 从桌面工程产出 `apps/desktop/dist/`，`pnpm build:desktop` 对同一渲染入口使用独立的 desktop 模式，应用写入 `apps/desktop/electron/dist/`。
- Flutter 在 `apps/mobile/` 维护 [pubspec.yaml](https://docs.flutter.dev/tools/pubspec)、`pubspec.lock` 和平台工程。只有一个 Flutter 应用时直接用 Flutter 工具链。出现多个 Dart 包后再评估 [Pub workspaces](https://dart.dev/tools/pub/workspaces)。
- `shared/` 内只放可发布、具备来源说明的数据。用显式清单挑选并校验各端随包资源。Flutter 构建前可复制到生成目录，避免符号链接、绝对路径或依赖开发机上的另一个项目。
- 根目录使用 pnpm 12、Turborepo、统一的 TypeScript / ESLint / Prettier 配置与 pnpm 锁文件。常用命令见[仓库首页](../../README.md)。首次跑 Web 无需安装 Flutter、Xcode 或 Android SDK。单独跑移动端也不要求启动桌面程序。

## 模块之间如何协作

```text
曲谱包 → 导入检查 → 时间线与声部 → 演奏计划 → 音频调度 → 混音与输出
                         ↓             ↓          ↓
                       目标音       提示与歌词    录音记录
                         ↑                        ↑
键盘 / 鼠标 / 触点 → 输入映射 → 按下或释放事件 → 乐器发声
```

- **输入层** 将按键、触点或吉他动作转换成独立的按下、释放、延音和拨弦事件。界面状态变更不阻塞发声。
- **演奏层** 解释轨道角色、节拍和模式，决定自动声部和目标组。界面从目标推导提示，音频模块不依赖 React 或 Flutter。
- **音频层** 网页保留 Web Audio 与现有 WebAssembly 复核。Electron 通过 Node-API 接入 C++ 调度、合成和混音，Flutter 后续通过 Dart FFI 接入。各端共用音高、节奏、力度和行为测试，允许设备输出波形有差异。
- **存储层** 提供曲库、设置、录音和用户选择文件的接口。Web 以 IndexedDB 为起点，桌面和移动端优先使用应用数据目录，可评估 SQLite 存元数据。凭文件格式迁移，禁止两端直接共享数据库文件。
- **视觉层** Ant Design 用于曲库、导入、配置等常规操作。实时动画与绘制局部更新。Flutter 复用输入语义和设计参数，自行实现组件、绘制和手势。

## 构建边界与发布

1. Web 正式部署走 HTTPS。应用壳与原创演示可按版本缓存，更新在停止演奏后切换。安装入口和离线行为按目标浏览器实测，缓存还没准备好时不显示「可离线」。参见 [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)。
2. Electron 只打开受信任的本地页面，启用上下文隔离、沙箱，关闭渲染页 Node 集成。preload 仅暴露演奏、伴奏 PCM、时钟和中断接口。校验消息来源和参数，禁止任意路径读写、任意命令或远程页面取得权限。参见 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)。
3. Flutter 分别核对手机和平板的横屏、多指、缩放、系统中断和分屏。曲谱导入失败须保留原有修订。
4. 日常工作在 `dev` 开展。只有明确授权才合入并推送 `main`，触发公开网页构建与发布。改动共享协议、示范曲或样例时同时跑已存在的两端测试。旧客户端需能安全拒绝不兼容的新包。
5. 独立版本可用 `web-v1.0.0`、`desktop-v2.0.0`、`mobile-v2.0.0` 标记。发布记录写清支持的曲谱版本、最低系统实测范围和升级恢复步骤。应用版本与文件格式版本分别管理。
