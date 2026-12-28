import { execFileSync } from 'node:child_process'
import {
  constants,
  cpSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Data } from 'resedit'
import { logo } from '../package.mjs'
import { version, buildNumber } from '../version.mjs'
import { filesIn, verifyApp } from './inventory.mjs'
import { sha256 } from './inputs.mjs'

function tool(variable, folder, filename) {
  if (process.env[variable]) return process.env[variable]
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    if (base && existsSync(join(base, folder, filename))) return join(base, folder, filename)
  }
  return filename
}

export function installerIcon() {
  const icon = new Data.IconFile()
  icon.icons = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
    data: new Data.RawIconItem(logo(size), size, size, 32),
    planes: 1,
  }))
  return Buffer.from(icon.generate())
}

export function planFiles(files) {
  const remove = []
  const directories = new Set()
  const assets = []
  for (const f of files) {
    if (
      !/^[a-z0-9_./音芽-]+$/i.test(f) ||
      f.split('/').some((p) => !p || p === '.' || p === '..') ||
      f === 'assets.txt' ||
      f === 'Uninstall.exe'
    )
      throw Error('安装清单路径无效')
    if (f.startsWith('resources/app/renderer/assets/')) assets.push(f.split('/').at(-1))
    remove.push('Delete "$0\\' + f.replaceAll('/', '\\') + '"')
    for (let dir = dirname(f); dir !== '.'; dir = dirname(dir))
      directories.add(dir.replaceAll('/', '\\'))
  }
  for (const dir of [...directories].sort((a, b) => b.length - a.length))
    remove.push('RMDir "$0\\' + dir + '"')
  remove.push('Delete "$0\\assets.txt"', 'Delete "$0\\Uninstall.exe"', 'RMDir "$0"')
  return { cleanup: remove.join('\r\n'), assets: assets.join('\r\n') + '\r\n' }
}
function checkEntries(files, root, unpacked) {
  const actual = filesIn(unpacked).filter((n) => !['assets.txt', 'Uninstall.exe'].includes(n))
  if (JSON.stringify(actual) !== JSON.stringify(files))
    throw Error('解包文件列表与预期不符 ' + actual.slice(0, 3).join(','))
  for (const f of files) {
    if (sha256(readFileSync(join(root, f))) !== sha256(readFileSync(join(unpacked, f))))
      throw Error('解包内容不符 ' + f)
  }
}

// 构建脚本和非 Windows 上的合成校验共用此函数。仅解包，不执行安装程序。
export function compileSetup(source, tmp, output, arch) {
  const cpu = arch === 'arm64' ? 'IsNativeARM64' : arch === 'x64' ? 'IsNativeAMD64' : ''
  if (!cpu) throw Error('需要 Windows x64 或 ARM64')
  const files = filesIn(source)
  const plan = planFiles(files)
  const write = (name, text) => writeFileSync(join(tmp, name), '\ufeff' + text, { flag: 'wx' })
  write('setup.nsi', readFileSync(new URL('setup.nsi', import.meta.url), 'utf8'))
  write(
    'version.nsh',
    '!define VERSION "' +
      version +
      '"\n!define BUILD ' +
      buildNumber +
      '\n!define CPU ' +
      cpu +
      '\n',
  )
  write('cleanup.nsh', plan.cleanup)
  writeFileSync(join(tmp, 'assets.txt'), plan.assets)
  writeFileSync(join(tmp, 'sprout.ico'), installerIcon())
  const local = join(tmp, 'payload')
  const command = tool('MAKENSIS', 'NSIS', 'makensis.exe')
  const unzip = tool('SEVENZIP', '7-Zip', '7z.exe')
  try {
    cpSync(source, local, { recursive: true, mode: constants.COPYFILE_FICLONE })
    const option = process.platform === 'win32' ? '/' : '-'
    execFileSync(command, [option + 'V2', option + 'WX', 'setup.nsi'], {
      cwd: tmp,
      windowsHide: true,
      stdio: 'inherit',
    })
  } finally {
    rmSync(local, { recursive: true, force: true, maxRetries: 4 })
  }
  renameSync(join(tmp, 'NoteSprout.exe'), output)
  const unpack = join(tmp, 'expanded')
  execFileSync(unzip, ['x', '-y', '-o' + unpack, output], { cwd: tmp, windowsHide: true })
  const app = join(unpack, 'Incoming')
  checkEntries(files, source, app)
  return app
}

export function windowsPackage(source, tmp, output, arch = process.arch) {
  const target = { platform: 'win32', arch }
  const manifest = verifyApp(source, true, target)
  const app = compileSetup(source, tmp, output, arch)
  const info = verifyApp(app, true, target)
  if (JSON.stringify(manifest) !== JSON.stringify(info)) throw Error('解包资源清单不一致')
  return { app, executable: join(app, '音芽.exe'), manifest: info }
}
