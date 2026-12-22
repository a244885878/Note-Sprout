// Zipformer 的中文词表先以 UTF-8 字节映射至可打印区，再按字节对编码。
// 这里用已知词表反查输入的汉字，不自动转写、替换或纠正用户提供的文字。
function encodeByte(byte: number) {
  const offset = byte < 145 ? 161 : byte < 156 ? 163 : byte < 164 ? 165 : byte < 217 ? 166 : 167
  return String.fromCodePoint(byte + offset)
}
export type Unit = { text: string; from: number; to: number }
export function tokenize(text: string, dictionary: string) {
  const entries = dictionary.trim().split(/\r?\n/)
  if (entries.length !== 1000) throw new Error('字表不完整')
  const table = new Map(entries.map((line, i) => [line.split(' ')[0], i]))
  const encoder = new TextEncoder()
  const tokens: number[] = []
  const lines: Unit[][] = []
  for (const raw of text.trim().split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const chars = Array.from(line.matchAll(/\p{Script=Han}/gu))
    if (!chars.length || Array.from(line).length > 42) return
    const units: Unit[] = []
    for (const [i, m] of chars.entries()) {
      const from = tokens.length
      let key = '▁' + Array.from(encoder.encode(m[0]), encodeByte).join('')
      while (key) {
        let size = key.length
        while (size && !table.has(key.slice(0, size))) size--
        if (!size) return
        tokens.push(table.get(key.slice(0, size))!)
        key = key.slice(size)
      }
      units.push({
        text: line.slice(i ? m.index : 0, chars[i + 1]?.index),
        from,
        to: tokens.length,
      })
    }
    lines.push(units)
  }
  return { tokens, lines }
}
