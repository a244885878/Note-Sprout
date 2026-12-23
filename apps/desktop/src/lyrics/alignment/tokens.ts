// Zipformer 的中文词表先以 UTF-8 字节映射至可打印区，再按字节对编码。
// 这里用已知词表反查输入的汉字，不自动转写、替换或纠正用户提供的文字。
function encodeByte(byte: number) {
  const offset = byte < 145 ? 161 : byte < 156 ? 163 : byte < 164 ? 165 : byte < 217 ? 166 : 167
  return String.fromCodePoint(byte + offset)
}
export type Unit = { text: string; from: number; to: number }
export function tokenize(text: string, dictionary: string, alternateVowels = false) {
  const entries = dictionary.trim().split(/\r?\n/)
  if (entries.length !== 1000) throw new Error('字表不完整')
  const table = new Map(entries.map((line, i) => [line.split(' ')[0], i]))
  const encoder = new TextEncoder()
  const encode = (s: string) => '▁' + Array.from(encoder.encode(s), encodeByte).join('')
  const tokens: number[] = []
  const glides = new Map<number, number>()
  const lines: Unit[][] = []
  for (const raw of text.trim().split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const chars = Array.from(line.matchAll(/\p{Script=Han}/gu))
    if (!chars.length || Array.from(line).length > 42) return
    const vocalise = chars.length >= 3 && chars.every((m) => /[喔哦噢]/u.test(m[0]))
    const units: Unit[] = []
    for (const [i, m] of chars.entries()) {
      const from = tokens.length
      // 衬词可能有几种同音写法。备选读音只参与模型匹配，输出仍切原文。
      const sound = alternateVowels && /[喔噢]/u.test(m[0]) ? '哦' : m[0]
      let key = encode(sound)
      // 连续拖腔的首字有时带 w 滑音，被语音模型听成“我”。只给首字
      // 增加起点候选，后续重复字和整句可信度仍须由原读音支持。
      if (!i && vocalise && table.has(key)) {
        const glide = table.get(encode('我'))
        if (glide !== undefined) glides.set(from, glide)
      }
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
  return { tokens, lines, glides }
}
