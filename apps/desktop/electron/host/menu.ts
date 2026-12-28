import { app, Menu } from 'electron'
import { join } from 'node:path'

export function configureDesktop() {
  app.setName('音芽')
  if (process.platform !== 'darwin') {
    app.setAppUserModelId('io.github.a244885878.notesprout.desktop')
    Menu.setApplicationMenu(null)
    return
  }
  if (!app.isPackaged) app.dock?.setIcon(join(__dirname, 'sprout.png'))
  app.setAboutPanelOptions({
    applicationName: '音芽 NoteSprout',
    applicationVersion: app.getVersion(),
    iconPath: join(__dirname, 'sprout.png'),
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '音芽',
        submenu: [
          { role: 'about', label: '关于音芽' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏音芽' },
          { role: 'hideOthers', label: '隐藏其他应用' },
          { role: 'unhide', label: '显示全部' },
          { type: 'separator' },
          { role: 'quit', label: '退出音芽' },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '复制' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { role: 'togglefullscreen', label: '切换全屏' },
          { type: 'separator' },
          { role: 'close', label: '关闭窗口' },
        ],
      },
    ]),
  )
}
