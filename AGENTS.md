# 音芽 Web 组件规范

适用于演奏室、曲库及转谱工具的网页和离线版。

- 通用组件优先使用 Ant Design。弹窗、确认、浮层、提示和表单控件统一使用项目安装的 `antd` 组件。使用 `Modal`、`Modal.useModal()` 或 `Popconfirm` 处理确认，短提示用 `Tooltip`，分段说明和交互内容用 `Popover`。不要使用浏览器原生对话框、HTML `title` 提示或自制浮层替代。
- 弹窗用 `open` 控制显隐。等待 `afterClose` 后再卸载或清空内容，保证取消、保存、Esc 和遮罩关闭都有完整的退出动画。
- 表单按需使用 `Form`、`Input`、`InputNumber`、`Select`、`Slider`、`Switch`、`Segmented`、`Button` 和 `Upload`。导入文件复用 `LocalUpload`，在本机读取，禁止默认网络上传。
- 可以按音芽的视觉风格改造样式。共用设置放在 `apps/desktop/src/MusicProvider.tsx` 的 `ConfigProvider`，局部样式优先使用组件语义类名和作用域 CSS。保留可访问名称、焦点、键盘操作、触屏操作和禁用状态。
- 多指琴键、SVG 谱面和音频播放等专用交互可保留专用实现。转谱工具仍须输出可离线运行的单个 HTML，不能依赖外部 CDN。
- 修改后运行 `pnpm check`，并在浏览器回归受影响的弹窗、输入、取消、保存和错误恢复。改动转谱工具时同时验证网页和下载版。

## 分支与发布规则

- 日常开发、修复和提交都在 `dev` 上进行。开始前核对当前分支和工作区，保留已有改动。
- 用户要求推送开发进度时只推送 `dev`。只有用户明确要求把改动合入 `main` 时，才将 `dev` 合并到 `main` 并推送。完成后切回 `dev`。
- 推送 `main` 会触发 GitHub Actions，自动检查、构建并发布 GitHub Pages。发布后核对工作流和线上地址。无需维护 `gh-pages` 分支。
- 仅发布公开构建。个人曲谱、歌词、录音和 `local-resources/` 始终留在本机。
