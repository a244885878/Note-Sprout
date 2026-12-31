export type Line = {
  at: number
  text: string
  missing?: boolean
  parts?: { at: number; word: string }[]
  stop?: number
}

// 一行开头多个方括号是重复段落。行内尖括号是增强 LRC 的字词标记。
// 空尾标记表示该句结束；重复段落按相对时间复用同一组标记。
export const tags = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
const inline = /<(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?>/g
const seconds = (m: RegExpMatchArray) =>
  Number(m[1]) * 60 + Number(m[2]) + Number('0.' + (m[3] ?? 0))
export function timedLine(line: string, offset: number): Line[] {
  const stamps = Array.from(line.matchAll(tags), seconds)
  const content = line.replace(tags, '').trim()
  const marks = Array.from(content.matchAll(inline))
  const text = content.replace(inline, '')
  return stamps.map((stamp) => {
    const at = Math.max(0, stamp - offset)
    if (!marks.length) return { at, text }
    const parts: { at: number; word: string }[] = []
    const prefix = content.slice(0, marks[0]!.index)
    if (prefix) parts.push({ at, word: prefix })
    let stop: number | undefined
    for (const [i, m] of marks.entries()) {
      const time = Math.max(at, seconds(m) - stamps[0]! + stamp - offset)
      if (time < (parts.at(-1)?.at ?? at)) return { at, text }
      const word = content.slice(m.index! + m[0].length, marks[i + 1]?.index)
      if (word) parts.push({ at: time, word })
      else if (i === marks.length - 1) stop = time
    }
    return { at, text, parts, stop }
  })
}
