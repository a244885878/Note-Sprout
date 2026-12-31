import { app, BrowserWindow, ipcMain, net, protocol, session, powerMonitor, shell } from 'electron'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openAudio } from './audio'
import { MicrophoneAccess } from './takes/capture/permission'
import { saveWave, cancelWave, exporting } from './takes/export/export'
import { Recorder } from './takes/capture/recorder'
import { configureDesktop } from './menu'
import { cancelWhole, readWhole, startWhole } from './whole/whole'
import { cancelPreview, requestPreview } from './preview/preview'
import { cancelReview, requestReview } from './review/review'

const port = process.argv.find((arg) => /^--studio-port=\d{1,5}$/.test(arg))?.split('=')[1]
const dev = !!port && !app.isPackaged
const origin = dev ? 'http://127.0.0.1:' + port : 'sprout://studio'
const page = origin + '/'
const directory = join(__dirname, 'renderer')
const webAudio = process.argv.includes('--web-audio')
const background = process.argv.includes('--background')
if (background) {
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
  // 自动验收只写终端，避免异常时弹出阻塞系统对话框。
  process.on('uncaughtException', (error) => {
    console.error(error)
    app.exit(1)
  })
}
let win: BrowserWindow | undefined
let audio: ReturnType<typeof openAudio> | undefined
let timer: ReturnType<typeof setInterval> | undefined
let failed = false
const mic = new MicrophoneAccess(
  page,
  (wc) => !background && !!win && wc === win.webContents && win.isVisible() && win.isFocused(),
)
let recorder: Recorder | undefined

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sprout',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

function trusted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
  return (
    !!win &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame?.url === page
  )
}
function interrupt(error = false) {
  mic.reset()
  void recorder?.stop('interrupted')
  audio?.command({ type: 'silence' })
  win?.webContents.send('studio:interrupt', error)
}
function recover() {
  if (!audio) return
  interrupt()
  failed = !audio.restart()
  if (failed) interrupt(true)
}
function listen() {
  ipcMain.handle('take:save-mix', async (e, value) => {
    if (!trusted(e) || !recorder || recorder.busy || exporting()) return false
    try {
      await recorder.archive.saveMix(value)
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('take:wave', (e, mix) =>
    trusted(e) && win && recorder ? saveWave(win, recorder, mix, background) : { status: 'failed' },
  )
  ipcMain.on('take:cancel-wave', (e) => {
    if (trusted(e)) void cancelWave()
  })
  ipcMain.handle('take:arm-mic', (e) => {
    if (!trusted(e) || !recorder || recorder.busy || exporting() || failed) return false
    mic.arm()
    return true
  })
  ipcMain.on('take:release-mic', (e) => {
    if (trusted(e)) mic.reset()
  })
  ipcMain.on('take:lost-input', (e) => {
    if (!trusted(e)) return
    mic.reset()
    void recorder?.stop('interrupted')
  })
  ipcMain.handle('take:start', (e, input) =>
    trusted(e) && !failed && !exporting() && !!recorder && (background || win?.isVisible())
      ? recorder.start(input)
      : false,
  )
  ipcMain.on('take:media', (e, block) => {
    if (trusted(e)) recorder?.receive(block)
  })
  ipcMain.on('take:mark', (e, value) => {
    if (trusted(e)) recorder?.mark(value)
  })
  ipcMain.handle('take:stop', (e) => (trusted(e) && recorder ? recorder.stop() : null))
  ipcMain.handle('take:list', (e) =>
    trusted(e) && recorder ? recorder.archive.list(recorder.current).catch(() => null) : null,
  )
  ipcMain.handle('take:read', (e, id, index, alignment) =>
    trusted(e) && recorder && !recorder.busy
      ? recorder.archive.read(id, index, alignment).catch(() => null)
      : null,
  )
  ipcMain.handle('take:remove', async (e, id) => {
    if (!trusted(e) || !recorder || recorder.busy || exporting()) return false
    try {
      await recorder.archive.remove(id)
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('studio:review', (e, request) => {
    if (!trusted(e)) throw new Error('无效的复核页面')
    return requestReview(request)
  })
  ipcMain.on('studio:cancel-review', (e, id) => {
    if (trusted(e) && Number.isSafeInteger(id) && id > 0) cancelReview(id)
  })
  ipcMain.handle('studio:whole-start', (e, data) => (trusted(e) ? startWhole(data) : null))
  ipcMain.handle('studio:whole-read', (e, id, index) => (trusted(e) ? readWhole(id, index) : null))
  ipcMain.on('studio:whole-cancel', (e, id) => {
    if (trusted(e) && Number.isSafeInteger(id) && id > 0) cancelWhole(id)
  })
  ipcMain.handle('studio:preview', (e, request) => {
    if (!trusted(e)) throw new Error('无效的试听页面')
    return requestPreview(request)
  })
  ipcMain.on('studio:cancel-preview', (e) => {
    if (trusted(e)) cancelPreview()
  })
  ipcMain.handle('studio:phrasing', (e, beatUs, line) =>
    trusted(e) && audio ? audio.phrasing(beatUs, line) : null,
  )
  ipcMain.handle('studio:piano', (e, value) => trusted(e) && !!audio?.setPiano(value))
  ipcMain.handle('studio:samples', (e, event) => trusted(e) && !!audio?.updateBank(event))
  ipcMain.on('studio:time', (e) => {
    e.returnValue = trusted(e) && audio ? audio.poll().seconds : 0
  })
  ipcMain.on('studio:command', (e, command) => {
    if (!trusted(e) || !audio) return
    if (
      !background &&
      !win?.isVisible() &&
      (command?.type === 'strike' || command?.type === 'backing')
    )
      return
    if (failed) {
      if (command?.type !== 'strike') return
      recover()
      if (failed) return
    }
    if (!audio.command(command)) interrupt(true)
  })
  ipcMain.on('studio:pcm', (e, bytes) => {
    if (trusted(e) && audio && !audio.pcm(bytes)) interrupt(true)
  })
  powerMonitor.on('suspend', () => interrupt())
  powerMonitor.on('resume', recover)
  powerMonitor.on('lock-screen', () => interrupt())
}

function createWindow() {
  if (!webAudio) {
    try {
      audio = openAudio(background ? 'muted' : 'live')
    } catch (e) {
      console.error('原生音频不可用，改用网页音频。', e)
    }
  }
  const title =
    '音芽 NoteSprout · ' +
    (audio ? '原生音频' : webAudio ? 'Web Audio' : 'Web Audio（原生输出不可用）')
  const window = new BrowserWindow({
    title,
    icon: join(__dirname, 'sprout.png'),
    width: 1360,
    height: 880,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#fcfaf5',
    show: false,
    skipTaskbar: background,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: !background,
      webSecurity: true,
      additionalArguments: audio ? ['--sprout-audio'] : [],
    },
  })
  win = window
  if (audio)
    recorder = new Recorder(join(app.getPath('userData'), 'Performances'), audio, (info) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send('take:ended', info)
    })
  if (background) window.webContents.setAudioMuted(true)
  window.on('page-title-updated', (e) => e.preventDefault())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (background) return { action: 'deny' }
    if (url === 'https://github.com/a244885878') void shell.openExternal(url)
    // 单文件工具没有主窗口的 preload 权限。仅允许这个本地页面，禁止再开子窗口。
    if (!dev && url === page + 'downloads/NoteSprout-Converter.html') {
      const tool = new BrowserWindow({
        parent: window,
        width: 1180,
        height: 820,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
      })
      tool.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      tool.webContents.on('will-navigate', (e) => e.preventDefault())
      void tool.loadURL(url)
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (e, url) => {
    if (url !== page) e.preventDefault()
  })
  window.webContents.on('will-redirect', (e) => e.preventDefault())
  window.webContents.on('will-attach-webview', (e) => e.preventDefault())
  function reset() {
    void cancelWave()
    mic.reset()
    void recorder?.stop('interrupted')
    cancelPreview()
    cancelWhole()
    cancelReview()
    audio?.command({ type: 'silence' })
    audio?.setPiano('original')
  }
  window.webContents.on('render-process-gone', reset)
  window.webContents.on('did-start-navigation', reset)
  window.on('blur', () => interrupt())
  window.on('hide', () => interrupt())
  window.on('minimize', () => interrupt())
  if (!background) window.once('ready-to-show', () => window.show())
  let closing = false
  window.on('close', (event) => {
    if (!recorder?.busy && !exporting()) return
    event.preventDefault()
    if (closing) return
    closing = true
    void Promise.all([recorder?.stop('interrupted'), cancelWave()]).finally(() => {
      closing = false
      if (!window.isDestroyed()) window.close()
    })
  })
  window.on('closed', () => {
    recorder = undefined
    cancelPreview()
    cancelWhole()
    cancelReview()
    clearInterval(timer)
    win = undefined
    audio?.close()
    audio = undefined
    failed = false
  })
  if (audio) {
    let visible = false
    let last = 0,
      stalled = 0
    timer = setInterval(() => {
      if (!audio || failed) return
      // macOS 上窗口在其他应用后面时，hide 事件可能等到再次激活才送达。
      const showing = window.isVisible() && !window.isMinimized()
      if (visible && !showing) interrupt()
      visible = showing
      const s = audio.poll()
      if (s.interrupted || (last === s.frames && ++stalled >= 20)) {
        stalled = 0
        recover()
        return
      }
      if (s.frames !== last) stalled = 0
      last = s.frames
      window.webContents.send('studio:clock', s.seconds)
    }, 25)
  }
  void window.loadURL(page)
}

app.whenReady().then(() => {
  configureDesktop()
  if (!dev)
    protocol.handle('sprout', async (request) => {
      const url = new URL(request.url)
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      const file = resolve(directory, path)
      if (
        url.host !== 'studio' ||
        request.method !== 'GET' ||
        !/^[\w./-]+$/.test(path) ||
        !file.startsWith(directory + sep)
      )
        return new Response(null, { status: 403 })
      const response = await net
        .fetch(pathToFileURL(file).href)
        .catch(() => new Response(null, { status: 404 }))
      if (path !== 'index.html') return response
      const headers = new Headers(response.headers)
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-src 'none'",
      )
      return new Response(response.body, { status: response.status, headers })
    })
  const local = session.defaultSession
  mic.attach(local)
  local.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (req, answer) => {
      const allowed =
        dev && (req.url.startsWith(page) || req.url.startsWith('ws://127.0.0.1:' + port + '/'))
      answer({ cancel: !allowed })
    },
  )
  listen()
  createWindow()
  app.on('activate', () => {
    if (!win) createWindow()
  })
})
app.on('window-all-closed', () => app.quit())
