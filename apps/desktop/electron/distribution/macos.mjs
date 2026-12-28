import { execFileSync } from 'node:child_process'
import {
  constants,
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { buildNumber } from '../version.mjs'
import { verifyApp } from './inventory.mjs'

const name = '音芽.app'
const id = 'io.github.a244885878.notesprout.desktop'
const buildVersion = '2.0.' + buildNumber
const pkgId = id + '.pkg'
const policy = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><array><dict>
<key>RootRelativeBundlePath</key><string>音芽.app</string>
<key>BundleIsRelocatable</key><false/>
<key>BundleIsVersionChecked</key><true/>
<key>BundleHasStrictIdentifier</key><true/>
<key>BundleOverwriteAction</key><string>upgrade</string>
</dict></array></plist>`

function check(app) {
  execFileSync('codesign', ['--verify', '--deep', '--strict', app])
  const field = (key) =>
    execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents/Info.plist')], {
      encoding: 'utf8',
    }).trim()
  if (
    field('CFBundleIdentifier') !== id ||
    field('CFBundleVersion') !== buildVersion ||
    field('CFBundleExecutable') !== '音芽' ||
    field('CFBundleIconFile') !== 'sprout.icns'
  )
    throw Error('应用版本、标识或图标不符')
  return verifyApp(app)
}

export function macPackage(source, tmp, output) {
  const input = check(source)
  const root = join(tmp, 'payload')
  const plist = join(tmp, 'components.plist')
  const unpack = join(tmp, 'expanded')
  try {
    cpSync(source, join(root, name), {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    })
    writeFileSync(plist, policy)
    execFileSync('pkgbuild', [
      '--root',
      root,
      '--component-plist',
      plist,
      '--install-location',
      '/Applications',
      '--ownership',
      'recommended',
      '--identifier',
      pkgId,
      '--version',
      buildVersion,
      output,
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(plist, { force: true })
  }
  // 候选包只在临时目录展开，不执行安装，不触碰现有应用和用户数据。
  execFileSync('pkgutil', ['--expand-full', output, unpack])
  const contents = readFileSync(join(unpack, 'PackageInfo'), 'utf8')
  if (
    !contents.includes('identifier="' + pkgId + '"') ||
    !contents.includes('version="' + buildVersion + '"') ||
    !contents.includes('install-location="/Applications"') ||
    existsSync(join(unpack, 'Scripts'))
  )
    throw Error('安装目标或安装包元数据异常')
  const entries = readdirSync(join(unpack, 'Payload'))
  if (entries.length !== 1 || entries[0] !== name) throw Error('安装包含有未预期的内容')
  const app = join(unpack, 'Payload', name)
  const actual = check(app)
  if (JSON.stringify(actual) !== JSON.stringify(input)) throw Error('解包内容不一致')
  return { app, executable: join(app, 'Contents/MacOS/音芽'), manifest: actual }
}
