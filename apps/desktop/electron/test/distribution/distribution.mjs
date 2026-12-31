import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  writeFileSync,
  existsSync,
  readFileSync,
  symlinkSync,
  mkdirSync,
  rmSync,
  unlinkSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import {
  approved,
  banks,
  copyGroup,
  publicModule,
  sha256,
  desktop,
} from '../../distribution/inputs.mjs'
import { verifyApp, privateReference, filesIn, appDir } from '../../distribution/inventory.mjs'
import { appPath, executable } from '../../package.mjs'

const manifest = verifyApp(appPath)
assert.ok(existsSync(executable))
assert.deepEqual(manifest.models, { voice: true, lyrics: true })
const file = appDir(appPath)
// 每套音色只允许一份完整 PCM，渲染脚本不应重新内联音色。
const headers = banks.map((name) => {
  const match = manifest.files.filter((row) => row[2] === approved.assets[name])
  assert.equal(match.length, 1)
  assert.equal(match[0][0], 'renderer/banks/' + name)
  return readFileSync(join(file, match[0][0])).subarray(0, 192).toString('base64')
})
for (const [name] of manifest.files) {
  if (!name.startsWith('renderer/assets/') || !name.endsWith('.js')) continue
  const script = readFileSync(join(file, name))
  for (const prefix of headers) assert.ok(!script.includes(prefix), '桌面脚本重复内联音色')
}
const notices = readFileSync(join(file, 'renderer/THIRD-PARTY.md'), 'utf8')
assert.ok(notices.includes('music-metadata') && notices.includes('signalsmith-stretch'))
assert.match(readFileSync(join(file, 'miniaudio-LICENSE.txt'), 'utf8'), /MIT No Attribution/)
assert.match(readFileSync(join(file, 'WORLD-LICENSE.txt'), 'utf8'), /Copyright .*M\. Morise/)
const resources = dirname(file)
const base = process.platform === 'darwin' ? resources : appPath
for (const name of ['LICENSE', 'LICENSES.chromium.html']) assert.ok(existsSync(join(base, name)))
assert.ok(!existsSync(join(resources, 'default_app.asar')))
if (process.platform === 'darwin') {
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath])
  const read = (key) =>
    execFileSync(
      'plutil',
      ['-extract', key, 'raw', '-o', '-', join(appPath, 'Contents/Info.plist')],
      { encoding: 'utf8' },
    ).trim()
  assert.equal(read('CFBundleIconFile'), 'sprout.icns')
  assert.ok(existsSync(join(resources, 'sprout.icns')))
  assert.equal(read('CFBundleExecutable'), '音芽')
  assert.match(read('NSMicrophoneUsageDescription'), /人声/)
}
const git = (args) => execFileSync('git', args, { cwd: desktop, encoding: 'utf8' }).trim()
assert.equal(git(['ls-files', '--', '../../local-resources/']), '')
assert.ok(git(['check-ignore', '../../local-resources/verification.wav']))
const tmp = mkdtempSync(join(tmpdir(), 'notesprout-public-'))
try {
  const input = join(tmp, 'input'),
    out = join(tmp, 'out')
  mkdirSync(input)
  const allowed = Buffer.from('public\n')
  const marker = Buffer.from('NOTE_SPROUT_PRIVATE_SENTINEL')
  const group = { 'only.txt': sha256(allowed) }
  writeFileSync(join(input, 'only.txt'), allowed)
  for (const name of ['hidden.notes.json', 'input.wav', 'song.lrc', 'identity.txt'])
    writeFileSync(join(input, name), marker)
  copyGroup(input, out, group)
  assert.deepEqual(filesIn(out), ['only.txt'])
  assert.ok(readFileSync(join(out, 'only.txt')).equals(allowed))
  writeFileSync(join(input, 'only.txt'), marker)
  assert.throws(() => copyGroup(input, join(tmp, 'invalid'), group), /校验失败/)
  if (process.platform !== 'win32') {
    unlinkSync(join(input, 'only.txt'))
    symlinkSync(join(out, 'only.txt'), join(input, 'only.txt'))
    assert.throws(() => copyGroup(input, join(tmp, 'link'), group), /资源类型无效/)
  }
  for (const id of [
    '/local-resources/demo.ts',
    'C:\\studio\\Performances\\x',
    'any/input.wav?inline',
    'score.notes.json',
    'proof.lrc?raw',
  ])
    assert.equal(publicModule(id), false)
  for (const name of ['renderer/index.html', 'renderer/downloads/NoteSprout-Converter.html']) {
    const content = readFileSync(join(file, name))
    assert.equal(privateReference(name, content), false)
    for (const value of [marker, Buffer.from('local-resources/scores/sentinel.json')])
      assert.equal(privateReference(name, Buffer.concat([content, value])), true)
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
const pins = ['voice', 'lyrics', 'assets', 'public'].reduce(
  (n, key) => n + Object.keys(approved[key]).length,
  0,
)
console.log(
  '通过桌面资源、文件清单、依赖声明与合成标记隔离',
  manifest.version,
  manifest.platform,
  manifest.arch,
  { pins, files: manifest.files.length, notices: notices.match(/^## /gm).length },
)
