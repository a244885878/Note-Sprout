import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 曲名和署名只在本机有对应源文件时注入。网页导入的同名曲不套用这个预设。
const guitarFile = /^(?:qingtian|晴天)\.(?:notes\.json|midi?|musicxml|xml)$/i
const guitar = {
  title: '晴天',
  author: '周杰伦',
  search: 'qingtian qt zhoujielun zjl Jay Chou 吉他指弹',
}

function pairedLyrics(directory: string, name: string, files: Set<string>) {
  const file = name.replace(/\.[^.]+$/, '.lrc')
  if (!files.has(file)) return
  try {
    const path = join(directory, file)
    if (statSync(path).size <= 64 * 1024) return readFileSync(path, 'utf8').trim()
  } catch {
    // 可选歌词无法读取时，仍载入曲谱。
  }
}

// 仅本机开发和个人构建调用，不向浏览器开放整个私人目录。
export function readScores(
  directory = fileURLToPath(new URL('../../local-resources/scores/', import.meta.url)),
) {
  try {
    const files = new Set(
      readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name),
    )
    const entries = [...files]
      .filter((name) => guitarFile.test(name) || /^[a-zA-Z0-9_-]+\.notes\.json$/.test(name))
      .sort((a, b) => Number(guitarFile.test(b)) - Number(guitarFile.test(a)) || a.localeCompare(b))
    return entries.map((name) => {
      try {
        const file = join(directory, name)
        const json = /\.json$/i.test(name)
        if (statSync(file).size > (json ? 256 * 1024 : 4 * 1024 * 1024)) return null
        const bytes = readFileSync(file)
        const fileKey = createHash('sha256').update(bytes).digest('hex')
        if (json) {
          const sheet = JSON.parse(bytes.toString('utf8'))
          if (!guitarFile.test(name)) return { ...sheet, fileKey, fingerstyle: undefined }
          return { ...guitar, fileKey, fingerstyle: { sheet } }
        }
        const fingerstyle = /xml$/i.test(name)
          ? { xml: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
          : { midi: bytes.toString('base64') }
        const syncedLyrics = pairedLyrics(directory, name, files)
        return { ...guitar, fileKey, fingerstyle, syncedLyrics }
      } catch {
        return null
      }
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}
