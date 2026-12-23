function artistName(value?: string) {
  const name = value?.trim() ?? ''
  return /^(作者未知|未知(?:作者|歌手|艺术家)?|unknown(?: artist)?|various artists)$/i.test(name)
    ? ''
    : name
}

// 优先识别带空格的分隔符，保留 A-Lin 一类艺名中的连字符。
function splitName(stem: string) {
  const name = stem.replace(/^\d{1,3}\s*[.、－–—-]\s*/, '')
  const separator = /\s+[-－–—]\s+/.exec(name) ?? /[-－–—]/.exec(name)
  if (!separator) return
  const author = artistName(name.slice(0, separator.index))
  const title = name.slice(separator.index + separator[0].length).trim()
  if (!author || !title || /^\d+$/.test(author)) return
  return { author, title }
}

export function cachedAudioAuthor(title: string, author: string) {
  if (author.trim() && author !== '作者未知') return author
  return splitName(title)?.author ?? author
}

async function readTags(file: File, signal: AbortSignal) {
  try {
    const { parseBlob, getArtist, lyricsToLrc, LyricsContentType } = await import('music-metadata')
    const { common, nativeTyped } = await parseBlob(file, { skipCovers: true, signal })
    // 通用标签会去掉 LRC 的 [offset]。ID3 的 USLT 保留原文，SYLT 用毫秒时间还原。
    const id3 = nativeTyped['ID3v2.4'] ?? nativeTyped['ID3v2.3']
    const candidates = id3?.USLT?.map((tag) => tag.text) ?? []
    for (const tag of id3?.USLT ? (id3.SYLT ?? []) : (common.lyrics ?? [])) {
      if (tag.contentType !== LyricsContentType.lyrics) continue
      candidates.push(tag.syncText.length ? lyricsToLrc(tag, { wordTimes: true }) : tag.text)
    }
    const lyrics = candidates
      .filter((text): text is string => !!text && text.length <= 65536)
      .map((text) => text.replace(/\r\n?/g, '\n').trim())
    const timed = (text: string) => Number(/\[\d+:/.test(text))
    return {
      title: common.title?.trim(),
      artist: artistName(getArtist(common)),
      credit: artistName(common.albumArtist) || artistName(common.composers?.join('、')),
      lyrics: lyrics.sort((a, b) => timed(b) - timed(a)),
    }
  } catch {
    // 标签损坏或格式不支持时，已解码的音频仍可按文件名导入。
    return
  }
}

export async function readAudioInfo(file: File, signal: AbortSignal) {
  const tags = await readTags(file, signal)
  signal.throwIfAborted()
  const stem = file.name.replace(/\.[^.]+$/, '').trim()
  const parts = splitName(stem)
  let title = tags?.title
  let author = tags?.artist
  // 标签已明确歌手时，不能把曲名自身的连字符当成歌手分隔符。
  if (parts && (!author || author.includes(parts.author) || parts.author.includes(author))) {
    author ||= parts.author
    if (!title || title === stem) title = parts.title
  }
  // 文件名可能比曲名标签多出合作歌手或现场版本信息。
  if (parts && title === parts.title.split(/\s*[（(]/, 1)[0]) title = parts.title
  return {
    title: (title || stem || '未命名曲目').slice(0, 30),
    author: (author || tags?.credit || '').slice(0, 50),
    ...(tags?.lyrics.length && { audioLyrics: tags.lyrics }),
  }
}
