function artistName(value?: string) {
  const name = value?.trim() ?? ''
  return /^(作者未知|未知(?:作者|歌手|艺术家)?|unknown(?: artist)?|various artists)$/i.test(name)
    ? ''
    : name
}

// 优先识别带空格的分隔符，保留 A-Lin 一类艺名中的连字符。
function splitName(stem: string, artist?: string) {
  const name = stripIndex(stem)
  if (trackNumber(name)) return
  // 标签已给出完整艺名时，A-Lin-曲名中的第一条横线也属于艺名。
  if (artist && name.startsWith(artist)) {
    const suffix = /^\s*[-－–—]\s*(.+)$/.exec(name.slice(artist.length))
    if (suffix) return { author: artist, title: suffix[1]!.trim() }
  }
  const separator = /\s+[-－–—]\s+/.exec(name) ?? /[-－–—]/.exec(name)
  if (!separator) return
  const author = artistName(name.slice(0, separator.index))
  const title = name.slice(separator.index + separator[0].length).trim()
  if (!author || !title || /^\d+$/.test(author)) return
  return { author, title }
}

function stripIndex(stem: string) {
  const prefix = /^(.+?)\s+[-－–—]\s+/.exec(stem)
  if (prefix && trackNumber(prefix[1]!)) return stem.slice(prefix[0].length)
  return stem.replace(/^\d{1,3}\s*(?:\.(?!\d)|[、－–—-])\s*/, '')
}

export function cachedAudioAuthor(title: string, author: string) {
  if (author.trim() && author !== '作者未知') return author
  return splitName(title)?.author ?? author
}

// 有些 CD 转录会把音轨序号同时写进多套标题标签。只识别完整的序号，
// 不把数字歌名、含 Track 的正式曲名或带演出版本的标题当作占位符。
function trackNumber(title: string) {
  return /^(?:(?:(?:audio|cd)\s*)?track|音轨|曲目)\s*[-_#.]?\s*\d{1,3}$/i.test(
    title.normalize('NFKC').trim(),
  )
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

function audioName(filename: string, title?: string, author?: string) {
  const stem = filename.replace(/\.[^.]+$/, '').trim()
  const parts = splitName(stem, author)
  let fromName = stripIndex(stem)
  // 标签已明确歌手时，不能把曲名自身的连字符当成歌手分隔符。
  if (parts && (!author || author.includes(parts.author) || parts.author.includes(author))) {
    author ||= parts.author
    fromName = parts.title
    if (!title || title === stem) title = parts.title
  }
  if (
    title &&
    trackNumber(title) &&
    fromName &&
    fromName !== author &&
    !trackNumber(fromName) &&
    !/^\d{1,3}$/.test(fromName)
  )
    title = fromName
  // 文件名可能比曲名标签多出合作歌手或现场版本信息。
  if (parts && title === parts.title.split(/\s*[（(]/, 1)[0]) title = parts.title
  return {
    title: (title || stem || '未命名曲目')
      .slice(0, 30)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd(),
    author,
  }
}

// 只有再次选择相同录音时才有原文件名可供比对。保留已保存的名称，等用户确认。
export function suggestTrackTitle(filename: string, saved: string, artist: string) {
  if (!trackNumber(saved)) return
  const { title } = audioName(filename, saved, artistName(artist))
  if (title && !trackNumber(title)) return title
}

export async function readAudioInfo(file: File, signal: AbortSignal) {
  const tags = await readTags(file, signal)
  signal.throwIfAborted()
  const { title, author } = audioName(file.name, tags?.title, tags?.artist)
  return {
    title,
    author: (author || tags?.credit || '').slice(0, 50),
    ...(tags?.lyrics.length && { audioLyrics: tags.lyrics }),
  }
}
