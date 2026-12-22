# Electron（预留）

后续在这里添加 Windows 和 macOS 的主进程、preload 与打包配置。开发时连接同一应用的 Vite 服务，打包时加载 `apps/desktop/dist/index.html`。渲染进程复用 [React 界面](../src/)，保持上下文隔离，仅通过受限接口提供本地文件和录音导出能力。
