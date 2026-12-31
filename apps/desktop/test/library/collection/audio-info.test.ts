import { expect, test, vi } from 'vitest'
import { read } from '../../../../../tools/converter/src/score'
import { restoreEntries } from '../../../src/collection/store/context'
import { buildSong } from '../../../src/importer/files/definition'
import { importWords, readMusic } from '../../../src/importer/files/read'
import { parseLines } from '../../../src/lyrics/timing/timeline'

// 只替代耗时的音频分析，标签读取、转谱和曲库还原均使用实际实现。
vi.mock('../../../src/transcribe/pipeline/separate', () => ({
  separate: (_file: File, _signal: AbortSignal, options: { mode: string }) =>
    options.mode === 'song'
      ? { bpm: 90, sections: [{ name: '练习', bars: ['C 12345432'] }] }
      : { bpm: 120, duration: 2, notes: [{ start: 0, end: 1, midi: 60 }] },
}))

function recording(name: string, artist = '', title = '', lyrics: string[] = [], synced = '') {
  // 合成短 ID3v2.4 文本帧和静音 MPEG 帧，不依赖外部音频文件。
  function frame(id: string, text: string) {
    const content = new TextEncoder().encode(text)
    return [...new TextEncoder().encode(id), 0, 0, 0, content.length + 1, 0, 0, 3, ...content]
  }
  const tags = [
    ...(artist ? frame('TPE1', artist) : []),
    ...(title ? frame('TIT2', title) : []),
    ...lyrics.flatMap((text, i) => frame('USLT', 'zho' + i + '\0' + text)),
    ...(synced ? frame('SYLT', 'zho\x02\x01\0' + synced) : []),
  ]
  const audio = new Uint8Array(417 * 4)
  for (let i = 0; i < audio.length; i += 417) audio.set([0xff, 0xfb, 0x90, 0x64], i)
  const header = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, tags.length, ...tags])
  return new File(tags.length ? [header, audio] : [audio], name, { type: 'audio/mpeg' })
}

const signal = new AbortController().signal
const song = { mode: 'song', progress: vi.fn(), store: vi.fn() } as const

test('内嵌 LRC 优先于纯文本，保留整体偏移与逐字时间，手动导入和清空优先', async () => {
  const timed = '[offset:+100]\n[00:01.00]<00:01.00>风<00:01.50>起'
  const file = recording('青叶-雨点.mp3', '', '', ['风起', timed])
  const { audioLyrics, ...data } = await readMusic(file, signal, song)
  const preview = buildSong(data)
  const words = importWords(preview, audioLyrics)
  expect(words).toBe(timed)
  expect(parseLines(words, preview)[0]).toMatchObject({
    at: 0.9,
    text: '风起',
    parts: [
      { word: '风', at: 0.9 },
      { word: '起', at: 1.4 },
    ],
  })
  expect(importWords(preview, audioLyrics, '另选歌词')).toBe('另选歌词')
  expect(importWords(preview, audioLyrics, '')).toBe('')
})

test('毫秒 SYLT 帧的时间优先于同文件无时间的 USLT', async () => {
  const file = recording('青叶-雨点.mp3', '', '', ['无时间'], '雨点\0\0\0\x04\0')
  const { audioLyrics, ...data } = await readMusic(file, signal, song)
  const preview = buildSong(data)
  expect(parseLines(importWords(preview, audioLyrics), preview)[0]).toMatchObject({
    at: 1.024,
    text: '雨点',
  })
})

test('内嵌歌词超出曲谱时回退到可用纯文本，不阻止音频导入', async () => {
  const file = recording('雨点.mp3', '', '', ['[08:00]过晚', '风起\r\n云落'])
  const { audioLyrics, ...data } = await readMusic(file, signal, { ...song, mode: 'solo' })
  const preview = buildSong(data)
  expect(importWords(preview, audioLyrics)).toBe('风起\n云落')
  expect(importWords(preview, ['[08:00]过晚'])).toBe('')
})

test('歌曲分轨和独奏导入优先读取内嵌歌手、曲名，转谱工具保留作者', async () => {
  const audio = recording('别名-录音.mp3', '青叶', '窗边练习')
  const info = { title: '窗边练习', author: '青叶' }
  expect(await readMusic(audio, signal, song)).toMatchObject({ ...info, backing: true })
  expect(await readMusic(audio, signal, { ...song, mode: 'solo' })).toMatchObject(info)
  expect((await read(audio, signal, 'song', vi.fn())).draft).toMatchObject(info)
  const hyphen = recording('雨点-现场版.mp3', '青叶', '雨点-现场版')
  expect(await readMusic(hyphen, signal, song)).toMatchObject({
    title: '雨点-现场版',
    author: '青叶',
  })
})

test('缺少标签时从文件名补全歌手，保留合作信息和艺名中的连字符', async () => {
  const audio = recording('青叶-窗边练习 (with 小白).mp3')
  expect(await readMusic(audio, signal, song)).toMatchObject({
    title: '窗边练习 (with 小白)',
    author: '青叶',
  })
  const partial = recording('01 - A-Lin - 雨点（现场版）.mp3', 'Unknown Artist', '雨点')
  expect(await readMusic(partial, signal, song)).toMatchObject({
    title: '雨点（现场版）',
    author: 'A-Lin',
  })
  expect((await readMusic(recording('01 - 雨点.mp3'), signal, song)).author).toBe('')
})

test('音轨编号让位给文件名里的曲名，曲库、独奏和转谱工具使用同一结果', async () => {
  const file = recording('青叶-窗边练习.mp3', '青叶', 'track 07')
  const info = { title: '窗边练习', author: '青叶' }
  expect(await readMusic(file, signal, song)).toMatchObject(info)
  expect(await readMusic(file, signal, { ...song, mode: 'solo' })).toMatchObject(info)
  expect((await read(file, signal, 'song', vi.fn())).draft).toMatchObject(info)
})

test.each([
  ['窗边练习.mp3', '青叶', 'TRACK07', '窗边练习'],
  ['02 - A-Lin - 雨点（现场版）.mp3', 'A-Lin', 'Track #02', '雨点（现场版）'],
  ['A-Lin-雨点.mp3', 'A-Lin', 'track 03', '雨点'],
  ['青叶-3.14.mp3', '青叶', 'Track 7', '3.14'],
  ['Track 07 - 窗边练习.mp3', '青叶', 'Track 7', '窗边练习'],
  ['07 - 青叶.mp3', '青叶', 'track 07', 'track 07'],
  ['青叶-雨点 (with 小白).mp3', '', '音轨 ０７', '雨点 (with 小白)'],
  ['雨点-现场版.mp3', '青叶', 'Audio Track 3', '雨点-现场版'],
  ['青叶-别名.mp3', '青叶', 'Track 07 (Live)', 'Track 07 (Live)'],
  ['青叶-别名.mp3', '青叶', '第七曲', '第七曲'],
  ['青叶-别名.mp3', '青叶', '2002', '2002'],
  ['青叶-Track 07.mp3', '青叶', 'Track 07', 'Track 07'],
  ['07.mp3', '青叶', 'Track 07', 'Track 07'],
])('曲名回退时保留有效标签和版本信息 · %s / %s / %s', async (name, artist, tag, title) => {
  expect((await readMusic(recording(name, artist, tag), signal, song)).title).toBe(title)
})

test('旧版分轨曲目按标题补全未知作者，保留手填作者和原始记录', async () => {
  const data = await readMusic(recording('雨点.mp3'), signal, song)
  const old = { ...data, title: '青叶-雨点', author: '作者未知' }
  const record = { id: 'old', data: old, raw: '', revision: 1 }
  const { rows } = restoreEntries(
    [],
    [record, { ...record, id: 'edited', data: { ...old, author: '手填歌手' } }],
  )
  expect(rows.map((row) => row.song.author)).toEqual(['青叶', '手填歌手'])
  expect(record.data.author).toBe('作者未知')
})
