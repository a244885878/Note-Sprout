import { createRequire } from 'node:module'
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { version } from '../version.mjs'
import { approved, banks, desktop, sha256 } from './inputs.mjs'
const require = createRequire(import.meta.url)
const seal = 'desktop-manifest.json'
export const appDir = (path, target = process) =>
  join(path, target.platform === 'darwin' ? 'Contents/Resources/app' : 'resources/app')

export function filesIn(root) {
  if (!lstatSync(root).isDirectory()) throw Error('目录无效')
  const files = []
  function list(prefix) {
    for (const item of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const file = prefix + item.name
      if (item.isSymbolicLink()) throw Error('应用资源禁止使用链接')
      if (item.isDirectory()) list(file + '/')
      else if (item.isFile()) files.push(file)
      else throw Error('应用资源类型无效')
    }
  }
  list('')
  return files.sort()
}

function fixed(files, strict) {
  const expected = new Map()
  for (const name of [
    'audio.node',
    'sprout.png',
    'package.json',
    'LICENSE',
    'miniaudio-LICENSE.txt',
    'Node-API-LICENSE.txt',
    'renderer/THIRD-PARTY.md',
    'renderer/index.html',
    'renderer/downloads/NoteSprout-Converter.html',
  ])
    expected.set(name, null)
  expected.set(
    'WORLD-LICENSE.txt',
    '6921ef0a65a931509b4055075fd847d7257c4094609075dd0615e8e997215f7e',
  )
  for (const name of filesIn(join(desktop, 'electron/host')))
    if (name.endsWith('.ts') && !name.endsWith('.d.ts'))
      expected.set(name.slice(0, -3) + '.js', null)
  for (const name of banks) expected.set('renderer/banks/' + name, approved.assets[name])
  for (const [name, hash] of Object.entries(approved.syllables))
    expected.set('renderer/electron/models/' + name, hash)
  for (const [name, hash] of Object.entries(approved.public)) expected.set('renderer/' + name, hash)
  const included = {}
  for (const group of ['voice', 'lyrics']) {
    const entries = Object.entries(approved[group])
    const has = entries.some(([name]) => files.includes('renderer/engine/' + name))
    included[group] = has
    if (strict || has)
      for (const [name, hash] of entries)
        expected.set('renderer/engine/' + name, name === 'voice-0.bin' ? approved.voiceHead : hash)
  }
  // Vite 在素材文件名中添加内容摘要，匹配后仍要核对文件字节。
  for (const [src, hash] of Object.entries(approved.assets)) {
    if (banks.includes(src)) continue
    const ext = extname(src)
    const prefix = 'renderer/assets/' + basename(src, ext) + '-'
    const matches = files.filter(
      (name) =>
        name.startsWith(prefix) &&
        name.endsWith(ext) &&
        /^[\w-]+$/.test(name.slice(prefix.length, -ext.length)),
    )
    if (matches.length !== 1) throw Error('桌面素材缺失或重复 ' + src)
    expected.set(matches[0], hash)
  }
  return { expected, included }
}

export function privateReference(name, bytes) {
  if (bytes.includes('NOTE_SPROUT_PRIVATE_SENTINEL') || bytes.includes('local-resources\\'))
    return true
  if (!bytes.includes('local-resources/')) return false
  if (name !== 'renderer/downloads/NoteSprout-Converter.html') return true
  // 离线转谱工具用这两处固定文本检查 .gitignore 并展示成功提示。
  const content = bytes.toString('utf8')
  return content
    .replace('.includes(`/local-resources/`)', '')
    .replace('曲谱已写入项目 local-resources/scores/。请刷新本机音芽页面，在曲库中选曲。', '')
    .includes('local-resources/')
}

export function inspect(root, strict = true, target = process) {
  const all = filesIn(root).filter((n) => n !== seal)
  const { expected, included } = fixed(all, strict)
  const items = []
  for (const name of all) {
    if (!expected.has(name) && !/^renderer\/assets\/[\w-]+-[\w-]{8,}\.(js|css)$/.test(name))
      throw Error('出现未登记的应用文件')
    const bytes = readFileSync(join(root, name))
    if (!bytes.length) throw Error('应用文件为空 ' + name)
    const digest = sha256(bytes)
    const pinned = expected.get(name)
    if (pinned && pinned !== digest) {
      if (
        !name.endsWith('.svg') ||
        sha256(Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'))) !== pinned
      )
        throw Error('发行资源内容不符 ' + name)
    }
    if (/\.(js|mjs|html|css)$/.test(name) && privateReference(name, bytes))
      throw Error('发现本机资料引用')
    if (name.endsWith('Converter.html') && !bytes.includes('data-local="false"'))
      throw Error('转谱工具须使用公开构建')
    if (name === 'package.json') {
      const pkg = JSON.parse(bytes.toString('utf8'))
      if (pkg.version !== version || pkg.main !== 'main.js' || pkg.name !== 'notesprout-desktop')
        throw Error('版本信息不符')
    }
    if (
      name === 'renderer/THIRD-PARTY.md' &&
      (!bytes.includes('## react -') || !bytes.includes('## antd -'))
    )
      throw Error('前端许可说明不完整')
    items.push([name, bytes.length, digest])
    expected.delete(name)
  }
  if (expected.size) throw Error('发行文件缺失 ' + expected.keys().next().value)
  return {
    format: 1,
    version,
    platform: target.platform,
    arch: target.arch,
    electron: require('electron/package.json').version,
    models: included,
    files: items,
  }
}
export function sealApp(root, target = process) {
  const manifest = inspect(root, false, target)
  writeFileSync(join(root, seal), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
}
export function verifyApp(path, strict = true, target = process) {
  const root = appDir(path, target)
  const actual = inspect(root, strict, target)
  const record = readFileSync(join(root, seal), 'utf8')
  if (record !== JSON.stringify(actual, null, 2) + '\n') throw Error('桌面资源清单与实际文件不一致')
  return actual
}
