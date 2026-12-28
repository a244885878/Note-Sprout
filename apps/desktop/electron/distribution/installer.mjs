import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { appPath } from '../package.mjs'
import { version } from '../version.mjs'
import { windowsPackage } from './windows.mjs'
import { macPackage } from './macos.mjs'

export async function digest(path) {
  const hash = createHash('sha256')
  for await (const data of createReadStream(path)) hash.update(data)
  return hash.digest('hex')
}
export async function packageDesktop(test) {
  const windows = process.platform === 'win32'
  if (!windows && process.platform !== 'darwin') throw Error('安装包支持 Windows 和 macOS')
  const parent = dirname(appPath)
  const label = 'NoteSprout-' + version + '-' + process.platform + '-' + process.arch
  const name = label + (windows ? '.exe' : '.pkg')
  const dir = join(parent, label)
  if (!test && existsSync(dir)) throw Error('已存在同版本安装包，请先核对已有产物。')
  const tmp = mkdtempSync(join(parent, '.installer-'))
  try {
    const output = join(tmp, 'artifacts')
    mkdirSync(output)
    const file = join(output, name)
    const extracted = windows ? windowsPackage(appPath, tmp, file) : macPackage(appPath, tmp, file)
    const hash = await digest(file)
    writeFileSync(file + '.sha256', hash + '  ' + name + '\n')
    console.log(
      '安装包已通过展开校验',
      name,
      lstatSync(file).size,
      '字节',
      extracted.manifest.files.length,
      '个应用文件',
    )
    if (test) await test(extracted)
    else {
      renameSync(output, dir)
      console.log('安装包和 SHA-256 文件已保存在', dir)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 4 })
  }
}
