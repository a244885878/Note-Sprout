// 部分播放器导出的 LRC 没有 BOM，时间标签里的 ASCII 字符可区分 UTF-16 字节序。
function encoding(bytes: Uint8Array) {
  const [a, b, c] = bytes
  if (a === 255 && b === 254) return 'utf-16le'
  if (a === 254 && b === 255) return 'utf-16be'
  if (a === 239 && b === 187 && c === 191) return 'utf-8'
  if (bytes.length % 2 === 0) {
    let even = 0,
      odd = 0
    for (let i = 0; i < bytes.length; i += 2) {
      if (bytes[i] === 0) even++
      if (bytes[i + 1] === 0) odd++
    }
    if (odd >= 4 && odd > even * 4) return 'utf-16le'
    if (even >= 4 && even > odd * 4) return 'utf-16be'
  }
}

export function decodeLyrics(bytes: Uint8Array) {
  const format = encoding(bytes)
  const decode = (name: string) => new TextDecoder(name, { fatal: true }).decode(bytes)
  const invalid = '无法读取歌词，请将文件另存为 UTF-8 编码的 TXT 或 LRC 后重试。'
  let text: string
  try {
    text = decode(format ?? 'utf-8')
  } catch {
    if (format) throw new Error(invalid)
    try {
      text = decode('gb18030')
    } catch {
      throw new Error(invalid)
    }
  }
  if (!text.trim()) throw new Error('歌词文件为空，请选择有内容的 TXT 或 LRC 文件。')
  if (text.includes('\uFFFD') || /[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g, '')))
    throw new Error(invalid)
  // 分小节的纯文本以空行表示没有歌词，不能直接 trim。
  return text.replace(/\r\n?/g, '\n')
}
