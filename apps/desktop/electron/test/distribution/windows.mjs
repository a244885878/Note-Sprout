import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'
import { compileSetup, installerIcon, planFiles } from '../../distribution/windows.mjs'
import { appPath, logo } from '../../package.mjs'
import { appDir, filesIn, verifyApp } from '../../distribution/inventory.mjs'
import { version } from '../../version.mjs'

const icon = Data.IconFile.from(installerIcon())
assert.deepEqual(
  icon.icons.map((i) => i.data.width),
  [16, 24, 32, 48, 64, 128, 256],
)
for (const item of icon.icons) assert.ok(logo(item.data.width).equals(Buffer.from(item.data.bin)))
for (const name of [
  '../bad',
  '/tmp',
  'x/../y',
  'x\\..\\file',
  'bad*',
  'unsafe\u0024',
  'a"b',
  'data:alternate',
])
  assert.throws(() => planFiles([name]))
const files = [
  '音芽.exe',
  'LICENSE',
  'locales/zh-CN.pak',
  'resources/app/main.js',
  'resources/app/renderer/assets/piano-8af567cd.js',
]
const { cleanup, assets } = planFiles(files)
assert.equal(assets, 'piano-8af567cd.js\r\n')
assert.ok(!/RMDir \/r|\*|Performances/.test(cleanup))
if (process.argv.includes('--compile')) {
  for (const arch of ['x64', 'arm64']) {
    const tmp = mkdtempSync(join(tmpdir(), 'notesprout-安装-'))
    try {
      const root = join(tmp, '模 拟')
      for (const file of files) {
        const path = join(root, file)
        mkdirSync(join(path, '..'), { recursive: true })
        writeFileSync(path, 'synthetic ' + arch + ' ' + file)
      }
      if (process.argv.includes('--resources') && arch === 'x64') {
        verifyApp(appPath)
        cpSync(join(appDir(appPath), 'renderer'), join(root, 'resources/app/renderer'), {
          recursive: true,
          mode: constants.COPYFILE_FICLONE,
        })
        console.log('加入公开资源验证，输入文件', filesIn(root).length)
      }
      const output = join(tmp, '音芽测试.exe')
      const expanded = compileSetup(root, tmp, output, arch)
      assert.equal(filesIn(expanded).filter((f) => files.includes(f)).length, files.length)
      const exe = NtExecutable.from(readFileSync(output), { ignoreCert: true })
      const res = NtExecutableResource.from(exe)
      assert.ok(Resource.IconGroupEntry.fromEntries(res.entries).length > 0)
      const [meta] = Resource.VersionInfo.fromEntries(res.entries)
      assert.equal(meta.getStringValues({ lang: 2052, codepage: 1200 }).ProductVersion, version)
      console.log('已验证 Windows 安装脚本编译、中文路径、图标和解包内容', arch)
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 4 })
    }
  }
}
console.log('通过图标尺寸与来源、安装路径限制和清理范围检查')
