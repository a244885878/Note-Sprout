import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const desktop = fileURLToPath(new URL('../../', import.meta.url))
export const approved = JSON.parse(
  readFileSync(new URL('./resources.json', import.meta.url), 'utf8'),
)
export const sha256 = (data) => createHash('sha256').update(data).digest('hex')
export const banks = ['FluidR3.bin', 'Folk.bin', 'Grand.bin']

// 不扫描 public。每级目录和最后的文件都禁止软链接，不能以相同文件名引入未登记内容。
function checked(root, name, expected) {
  if (!lstatSync(root).isDirectory()) throw Error('资源根目录无效')
  let path = root
  for (const part of name.split('/')) {
    if (!/^[a-z0-9_.-]+$/i.test(part) || part === '.' || part === '..') throw Error('资源路径无效')
    path = join(path, part)
    const s = lstatSync(path)
    if (s.isSymbolicLink() || (!s.isFile() && !s.isDirectory()) || s.size > 64 * 1024 * 1024)
      throw Error('资源类型无效 ' + name)
  }
  let data = readFileSync(path)
  if (/\.(m?js|txt|svg)$/.test(name))
    data = Buffer.from(data.toString('utf8').replaceAll('\r\n', '\n'))
  if (sha256(data) !== expected) throw Error('公开资源校验失败 ' + name)
  return data
}

export function copyGroup(root, out, group) {
  for (const [name, expected] of Object.entries(group)) {
    const data = checked(root, name, expected)
    const dest = join(out, name)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, data, { flag: 'wx' })
  }
}

export function checkAssets() {
  for (const [name, hash] of Object.entries(approved.assets))
    checked(join(desktop, 'src/assets'), name, hash)
}

export function copyBanks(renderer) {
  const group = Object.fromEntries(banks.map((name) => [name, approved.assets[name]]))
  copyGroup(join(desktop, 'src/assets'), join(renderer, 'banks'), group)
}

// 仅在桌面打包时替换 Vite 内联导入。网页对照仍按原有方式读取 Base64 分区，
// 三套 PCM 在离线包里各存一份，原生引擎和对照页读取同一个文件。
function bankModule(id) {
  const [src, query] = id.split('?')
  if (!query || !src.endsWith('.bin')) return
  const name = relative(join(desktop, 'src/assets'), src)
  if (!banks.includes(name)) return
  const url = 'new URL(' + JSON.stringify('/banks/' + name) + ', globalThis.location.href).href'
  if (name === 'Grand.bin' && query === 'url') return 'export default ' + url
  if (query !== 'url&inline') throw Error('不支持的音色导入 ' + name)
  return `async function read() {
    const response = await fetch(${url})
    if (!response.ok) throw Error('未找到桌面音色 ${name}')
    const bytes = new Uint8Array(await response.arrayBuffer())
    return 'data:application/octet-stream;base64,' + bytes.toBase64()
  }
  export default await read()`
}

function optional(root, out, key) {
  const group = approved[key]
  const count = Object.keys(group).filter((n) => existsSync(join(root, n))).length
  if (count === 0) return false
  if (count !== Object.keys(group).length) throw Error('离线资源不完整，请运行 pnpm prepare:' + key)
  copyGroup(root, out, group)
  return true
}

export function publicResources(root, out) {
  copyGroup(root, out, approved.public)
  const engine = join(root, 'engine')
  const target = join(out, 'engine')
  const voice = optional(engine, target, 'voice')
  const lyrics = optional(engine, target, 'lyrics')
  if (!voice || !lyrics)
    console.warn('缺少离线模型，只适合本地调试。发行前请准备 voice 和 lyrics。')
  return { voice, lyrics }
}

export function publicModule(name) {
  const id = name.split('?')[0].replaceAll('\\', '/')
  return (
    !/(?:^|\/)(?:local-resources|Performances|native-output)(?:\/|$)/i.test(id) &&
    !/\.(?:notes\.json|nsjob|nsresult|mid|midi|musicxml|lrc|wav|flac|aac|m4a|mp3|ogg|aiff?|f32|jsonl)$/i.test(
      id,
    )
  )
}

// 先生成公开文件，再由项目原有 voiceModel 插件转换首个模型分片。所有改动仅作用于构建目录。
export function desktopBuild(outDir) {
  const resources = {
    name: 'desktop-public',
    enforce: 'pre',
    load: bankModule,
    buildStart: checkAssets,
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const id of chunk.moduleIds) {
          if (!publicModule(id)) throw Error('发现非公开的桌面模块，已停止构建')
          const path = relative(join(desktop, 'src/assets'), id.split('?')[0]).replaceAll('\\', '/')
          if (
            !path.startsWith('../') &&
            !path.includes(':') &&
            !Object.hasOwn(approved.assets, path)
          )
            throw Error('静态素材未登记，请核实来源和许可')
        }
      }
    },
    writeBundle: {
      order: 'pre',
      sequential: true,
      handler({ dir }) {
        if (!dir || dir !== outDir) throw Error('桌面构建输出目录无效')
        copyBanks(dir)
        copyGroup(
          join(desktop, 'electron/models'),
          join(dir, 'electron/models'),
          approved.syllables,
        )
        publicResources(join(desktop, 'public'), dir)
      },
    },
  }
  return {
    mode: 'desktop',
    plugins: [resources],
    build: { outDir, copyPublicDir: false, license: { fileName: 'THIRD-PARTY.md' } },
  }
}
