import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { Resource, NtExecutable, NtExecutableResource } from 'resedit'
import { appPath, logo, windowsBundle } from '../../package.mjs'
import { version, buildNumber } from '../../version.mjs'
import { appDir, filesIn, verifyApp } from '../../distribution/inventory.mjs'
import { digest } from '../../distribution/installer.mjs'
import { windowsPackage } from '../../distribution/windows.mjs'
import { checkHost, compileWindows } from './windowsNative.mjs'

const require = createRequire(import.meta.url)
const shared = (manifest) => manifest.files.filter(([name]) => name !== 'audio.node')

// 只解包与锁定版本、目标架构和官方摘要匹配的 Electron。不会执行 Windows 二进制。
async function unpack(tmp, archive, arch) {
  const electron = require('electron/package.json').version
  const expected =
    require('electron/checksums.json')['electron-v' + electron + '-win32-' + arch + '.zip']
  const zip = join(tmp, 'runtime.zip')
  copyFileSync(archive, zip, constants.COPYFILE_FICLONE)
  if (!expected || (await digest(zip)) !== expected) throw Error('Electron Windows 压缩包校验失败')
  const runtime = join(tmp, 'runtime')
  execFileSync('unzip', ['-q', zip, '-d', runtime])
  rmSync(zip)
  const files = filesIn(runtime)
  for (const name of [
    'electron.exe',
    'LICENSE',
    'LICENSES.chromium.html',
    'resources/default_app.asar',
    'locales/zh-CN.pak',
  ])
    assert.ok(files.includes(name), '运行时缺少 ' + name)
  return runtime
}

function checkResources(path) {
  const exe = NtExecutable.from(readFileSync(path))
  const { entries } = NtExecutableResource.from(exe)
  const groups = Resource.IconGroupEntry.fromEntries(entries)
  assert.ok(groups.length, '缺少应用图标')
  for (const group of groups) {
    const icons = group.getIconItemsFromEntries(entries)
    assert.deepEqual(
      icons.map((item) => item.width || 256).sort((a, b) => a - b),
      [16, 24, 32, 48, 64, 128, 256],
    )
    for (const item of icons) assert.ok(logo(item.width || 256).equals(Buffer.from(item.bin)))
  }
  const [meta] = Resource.VersionInfo.fromEntries(entries)
  const info = meta.getStringValues({ lang: 1033, codepage: 1200 })
  assert.equal(info.ProductName, '音芽')
  assert.equal(info.ProductVersion, version)
  assert.equal(info.OriginalFilename, '音芽.exe')
  assert.equal(info.FileVersion, '2.0.0.' + buildNumber)
}

export async function cross(inputs, arch, archive) {
  const tmp = mkdtempSync(join(dirname(appPath), '.cross-'))
  try {
    const runtime = await unpack(tmp, archive, arch)
    const source = verifyApp(appPath)
    const native = compileWindows(inputs, join(tmp, 'build'), arch)
    const app = join(tmp, 'app')
    // 按已验收的本机应用清单逐文件复制，排除宿主模块与旧平台的清单。
    for (const [name] of shared(source)) {
      const dest = join(app, name)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(join(appDir(appPath), name), dest, constants.COPYFILE_FICLONE)
    }
    copyFileSync(native.addon, join(app, 'audio.node'))
    const target = join(tmp, '音芽')
    await windowsBundle(target, app, runtime, arch)
    rmSync(runtime, { recursive: true })
    const info = verifyApp(target, true, { platform: 'win32', arch })
    assert.deepEqual(shared(info), shared(source))
    assert.ok(!existsSync(join(target, 'electron.exe')))
    assert.ok(!existsSync(join(target, 'resources/default_app.asar')))
    const exe = join(target, '音芽.exe')
    checkHost(exe, arch, native.symbols)
    checkResources(exe)
    console.log('已检查 Windows', arch, '宿主的接口、图标、版本及公开资源，开始打包')
    const output = join(tmp, 'test-setup.exe')
    const unpacked = windowsPackage(target, tmp, output, arch)
    assert.deepEqual(unpacked.manifest, info)
    console.log(
      '已验证 Windows',
      arch,
      version,
      statSync(output).size,
      '字节，逐项解包核对',
      filesIn(target).length,
      '个文件。未执行安装。',
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 4 })
  }
}
