import { sealApp, verifyApp } from './distribution/inventory.mjs'
import { desktopBuild } from './distribution/inputs.mjs'
import { buildNumber, version as desktopVersion } from './version.mjs'
import { Resvg } from '@resvg/resvg-js'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import {
  constants,
  cpSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)
const mac = process.platform === 'darwin'
const folder = fileURLToPath(new URL('./dist/', import.meta.url))
const product = mac ? '音芽.app' : '音芽'
export const appPath = join(folder, product)
export const executable = mac ? join(appPath, 'Contents/MacOS/音芽') : join(appPath, '音芽.exe')
const source = readFileSync(new URL('../src/assets/sprout.svg', import.meta.url), 'utf8')
// 桌面图标自带浅象牙色底，避免系统给透明标志加上默认灰底。保留网页原始标志。
export function logo(size) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 90 90">
    <defs>
      <linearGradient id="paper" x1="0" y1="0" x2="0.2" y2="1">
        <stop stop-color="#fffef8"/>
        <stop offset="1" stop-color="#f7eedb"/>
      </linearGradient>
    </defs>
    <path fill="url(#paper)" d="M34 9H56C74 9 81 16 81 34V56C81 74 74 81 56 81H34C16 81 9 74 9 56V34C9 16 16 9 34 9Z"/>
    ${source.replace('<svg ', '<svg x="23" y="21" width="44" height="48" ')}
  </svg>`
  return new Resvg(svg).render().asPng()
}
const copy = (src, dest) =>
  cpSync(src, dest, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })

function macBundle(target, app) {
  const runtime = join(dirname(require.resolve('electron')), 'dist')
  copy(join(runtime, 'Electron.app'), target)
  const contents = join(target, 'Contents')
  const res = join(contents, 'Resources')
  rmSync(join(res, 'default_app.asar'), { force: true })
  renameSync(join(contents, 'MacOS/Electron'), join(contents, 'MacOS/音芽'))
  renameSync(app, join(res, 'app'))
  const icons = join(dirname(target), 'sprout.iconset')
  mkdirSync(icons)
  for (const base of [16, 32, 128, 256, 512]) {
    for (const ratio of [1, 2]) {
      writeFileSync(
        join(icons, 'icon_' + base + 'x' + base + (ratio === 2 ? '@2x' : '') + '.png'),
        logo(base * ratio),
      )
    }
  }
  execFileSync('iconutil', ['-c', 'icns', icons, '-o', join(res, 'sprout.icns')])
  rmSync(join(res, 'electron.icns'), { force: true })
  const plist = join(contents, 'Info.plist')
  const values = {
    NSMicrophoneUsageDescription: '仅在你选择录制人声时使用麦克风。录音会单独保存在这台电脑上。',
    CFBundleName: '音芽',
    CFBundleDisplayName: '音芽',
    CFBundleExecutable: '音芽',
    CFBundleIdentifier: 'io.github.a244885878.notesprout.desktop',
    CFBundleIconFile: 'sprout.icns',
    CFBundleVersion: '2.0.' + buildNumber,
    CFBundleShortVersionString: '2.0.0',
    LSApplicationCategoryType: 'public.app-category.music',
  }
  for (const [key, value] of Object.entries(values))
    execFileSync('plutil', ['-replace', key, '-string', value, plist])
  execFileSync('plutil', ['-remove', 'ElectronAsarIntegrity', plist])
  for (const name of ['LICENSE', 'LICENSES.chromium.html'])
    copyFileSync(join(runtime, name), join(res, name))
  // 本机开发签名。正式发行前另行签名、公证。
  execFileSync('codesign', ['--force', '--sign', '-', join(res, 'app/audio.node')])
  sealApp(join(res, 'app'))
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', target])
  execFileSync('codesign', ['--verify', '--deep', '--strict', target])
}

export async function windowsBundle(
  target,
  app,
  runtime = dirname(require('electron')),
  arch = process.arch,
) {
  const { Data, Resource, NtExecutable, NtExecutableResource } = await import('resedit')
  if (!['x64', 'arm64'].includes(arch)) throw Error('仅支持 Windows x64 和 ARM64')
  copy(runtime, target)
  const resources = join(target, 'resources')
  rmSync(join(resources, 'default_app.asar'), { force: true })
  sealApp(app, { platform: 'win32', arch })
  renameSync(app, join(resources, 'app'))
  const binary = join(target, 'electron.exe')
  const exe = NtExecutable.from(readFileSync(binary), { ignoreCert: true })
  const res = NtExecutableResource.from(exe)
  const icons = [16, 24, 32, 48, 64, 128, 256].map(
    (size) => new Data.RawIconItem(logo(size), size, size, 32),
  )
  for (const { id, lang } of Resource.IconGroupEntry.fromEntries(res.entries)) {
    Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, icons)
  }
  for (const version of Resource.VersionInfo.fromEntries(res.entries)) {
    version.setFileVersion(2, 0, 0, buildNumber, 1033)
    version.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: '音芽 NoteSprout',
        ProductName: '音芽',
        OriginalFilename: '音芽.exe',
        ProductVersion: desktopVersion,
      },
    )
    version.outputToResourceEntries(res.entries)
  }
  res.outputResource(exe)
  writeFileSync(join(target, '音芽.exe'), Buffer.from(exe.generate()))
  rmSync(binary)
}

// 新版本在独立目录完整生成，失败不覆盖上一次可运行的本地版本。
export async function bundle(compile, build, checkUpgrade) {
  if (!mac && process.platform !== 'win32') throw new Error('桌面客户端支持 macOS 和 Windows')
  const cache = mkdtempSync(join(tmpdir(), 'notesprout-runtime-'))
  const stage = mkdtempSync(join(folder, '.build-'))
  try {
    process.env.electron_config_cache = cache
    require('electron')
    const app = join(stage, 'app')
    await compile(app)
    await build(desktopBuild(join(app, 'renderer')))
    const target = join(stage, product)
    if (mac) macBundle(target, app)
    else await windowsBundle(target, app)
    const verified = verifyApp(target, false)
    console.log('已检查桌面应用文件', verified.files.length, verified.models)
    if (checkUpgrade) {
      if (!existsSync(appPath)) throw Error('缺少用于升级对照的本地应用，请先生成上一版本')
      await checkUpgrade(appPath, target)
    }
    const old = join(stage, 'previous')
    if (existsSync(appPath)) renameSync(appPath, old)
    try {
      renameSync(target, appPath)
    } catch (error) {
      if (existsSync(old)) renameSync(old, appPath)
      throw error
    }
    console.log('已构建', appPath)
  } finally {
    rmSync(stage, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
  }
}
