# Monorepo 架构

[文档首页](../README.md) · [跨端协议](曲谱与跨端协议.md) · [交付计划](../交付/开发顺序与验收.md)

## 一条主线，独立构建

仓库只设桌面和平板两个应用。网页是桌面应用的构建目标。一次曲谱变更可以同时检查两端读写和示例。各端按自己的版本发布，不维护长期分叉的 PC 与平板分支。

| 目标 | 技术与边界 | 选择依据 |
| --- | --- | --- |
| 1.0 PC Web | React、TypeScript、Vite、Ant Design。原生按钮绘制琴键，SVG 绘制五线谱 | 验证 75 键紧凑键盘、黑白键合奏和曲库流程 |
| 1.0 平板 Web | 同一 Web 应用，独立触控布局 | 提前在 iPad 和 Android 平板验证触控、音频与离线使用 |
| 2.0 Windows / macOS | Electron 加载 Web 的本地构建产物 | 复用 PC 界面，增加本地文件、录音与导出 |
| 2.0 iPadOS / Android 平板 | Flutter、Dart、自绘乐器和触控处理，音频服务可接原生实现 | 能独立打磨多指、动画和实时音频，接受维护两套客户端的成本 |

[Electron 支持桌面系统](https://www.electronjs.org/docs/latest/)。[Flutter 自有渲染引擎](https://docs.flutter.dev/resources/architectural-overview)适合独立绘制琴键和琴弦。选择 Flutter 的依据是平板体验优先，点击到发声的延迟仍需实测。当前路线不引入 Capacitor，不开发手机端。

## 建议目录

当前已接入 `apps/desktop` 和 `packages/music-theory`。桌面应用用 Vite 构建网页，琴面、音频和跟谱逻辑位于 `apps/desktop/src/piano/`，谱面位于 `apps/desktop/src/score/`。`apps/desktop/electron/` 和 `apps/tablet/` 先保留接入说明。下方其余目录随功能落地逐步增加。

```text
Note-Sprout/
├── apps/
│   ├── desktop/            网页与 Electron 共用的桌面工程
│   │   ├── src/            React 渲染入口、PC 与平板浏览器布局
│   │   └── electron/       预留主进程、preload、打包配置
│   └── tablet/             Flutter 工程、平台适配、iPadOS 与 Android 平板
├── packages/               TypeScript 工作区
│   ├── music-theory/       音高、音程、节拍与和弦
│   ├── player/             导入与播放计划、练习判定、输入映射
│   ├── audio-engine/       时钟、声部、混音、音频输出
│   ├── instruments/        合成器、拨弦等乐器实现
│   └── ui/                 可复用的 Web 控件、键帽与提示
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

- Web 与 Electron 共用根 `pnpm-lock.yaml`。`pnpm build:web` 从桌面工程产出 `apps/desktop/dist/`，之后 Electron 加载同一入口。
- Flutter 在 `apps/tablet/` 维护 [pubspec.yaml](https://docs.flutter.dev/tools/pubspec)、`pubspec.lock` 和平台工程。只有一个 Flutter 应用时直接用 Flutter 工具链。出现多个 Dart 包后再评估 [Pub workspaces](https://dart.dev/tools/pub/workspaces)。
- `shared/` 内只放可发布、具备来源说明的数据。用显式清单挑选并校验各端随包资源。Flutter 构建前可复制到生成目录，避免符号链接、绝对路径或依赖开发机上的另一个项目。
- 根目录使用 pnpm 12、Turborepo、统一的 TypeScript / ESLint / Prettier 配置与 pnpm 锁文件。常用命令见[仓库首页](../../README.md)。首次跑 Web 无需安装 Flutter、Xcode 或 Android SDK。单独跑平板端也不要求启动桌面程序。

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
- **音频层** 负责实际合成、声部寿命和调度。两端共享音高、节奏、力度和行为测试，允许具体算法及波形有差异。若维护两套合成器成为瓶颈，再评估 C++ 核心、WebAssembly 和 Dart FFI。
- **存储层** 提供曲库、设置、录音和用户选择文件的接口。Web 以 IndexedDB 为起点，桌面和平板优先使用应用数据目录，可评估 SQLite 存元数据。凭文件格式迁移，禁止两端直接共享数据库文件。
- **视觉层** Ant Design 用于曲库、导入、配置等常规操作。实时动画与绘制局部更新。Flutter 复用输入语义和设计参数，自行实现组件、绘制和手势。

## 构建边界与发布

1. Web 正式部署走 HTTPS。应用壳与原创演示可按版本缓存，更新在停止演奏后切换。安装入口和离线行为按目标浏览器实测，缓存还没准备好时不显示「可离线」。参见 [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)。
2. Electron 只打开受信任的本地页面，启用上下文隔离、沙箱，关闭渲染页 Node 集成。preload 仅暴露选择、导入、导出等窄接口。校验消息来源和参数，禁止任意路径读写、任意命令或远程页面取得权限。参见 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)。
3. Flutter 只定义平板为分发及测试目标。打包时分别核对 iPad 目标设备、Android 平板分发设置和商店实际筛选结果。没有手机专属布局、手机发布包或手机验收任务。
4. 每项功能从 `main` 新开短分支，例如 `codex/tablet-keyboard`。合并前检查受影响端。改动共享协议、示范曲或样例时同时跑已存在的两端测试。旧客户端需能安全拒绝不兼容的新包。
5. 独立版本可用 `web-v1.0.0`、`desktop-v2.0.0`、`tablet-v2.0.0` 标记。发布记录写清支持的曲谱版本、最低系统实测范围和升级恢复步骤。应用版本与文件格式版本分别管理。
