# 音芽桌面应用

`src/` 是唯一的 React + TypeScript 渲染入口。Vite 负责开发、网页构建和预览。Ant Design 管理主题、曲谱卡片、操作按钮、音色与音区选择、音量、提示和说明。琴键用原生按钮处理多个触点，示范曲的五线谱用 SVG 绘制。

组件按功能和专用 SCSS 放在一起。例如[键盘](src/piano/keyboard/)管理琴键与音区，[音色](src/piano/tones/)管理音色菜单和推荐，[演奏状态](src/piano/session/)负责输入与回放控制。[演奏室](src/studio/)和[全局主题](src/theme/)保留原有加载顺序。网页与客户端通过 Vite 编译 SCSS，[单文件转谱工具](src/converter/)在构建阶段内嵌样式、字体与图片。

单元测试按功能放在 [test/](test/)，打包后的原生与界面回归放在 [electron/test/](electron/test/)。改动目录时同时检查 [Vite 的桌面替换项](vite.config.ts)、Worker、原生子进程路径及转谱工具的内联资源。

在仓库根目录运行 `pnpm dev`。使用 `pnpm build:web` 构建网页，部署 `apps/desktop/dist/` 整个目录，`pnpm preview` 可在本地预览。构建采用相对路径。开发环境默认只监听本机回环地址。

- [曲谱与按键提示](src/score)和[声音、输入及练习状态](src/piano)共用《窗台上的芽》的音符表。
- [共享乐理包](../../packages/music-theory/)提供 88 键音名、音高与物理键映射。
- [electron/](electron/) 使用独立的 `pnpm dev:desktop` 与 `pnpm build:desktop`，桌面产物位于 `electron/dist/`，与网页构建分开。
