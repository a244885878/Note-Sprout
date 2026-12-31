import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import {
  buildSong,
  legacyKey,
  prepare,
  type Definition,
} from '../../../src/importer/files/definition'
import { fromMelody } from '../../../src/importer/vocal/melody'
import { readMusic, readWords, sample } from '../../../src/importer/files/read'
import {
  canRemove,
  defaults,
  lyricLabel,
  removalNote,
  restoreEntries,
} from '../../../src/collection/store/context'
import { cueAt, lyricTimeline } from '../../../src/lyrics/timing/timeline'
import ImportProgress from '../../../src/collection/import/ImportProgress'
import Guide from '../../../src/score/guide/Guide'
import Score from '../../../src/score/notation/Score'

const melody = fromMelody({
  bpm: 120,
  duration: 3,
  notes: [
    { midi: 49, start: 1, end: 1.5 },
    { midi: 61, start: 1, end: 1.5, velocity: 59 },
    { midi: 60, start: 1.5, end: 2, velocity: 60 },
    { midi: 67, start: 2, end: 3, velocity: 85 },
  ],
})
const tune: Definition = { title: '练习曲', author: '', format: 'MIDI', melody }
const song = buildSong(tune)
const read = (name: string, text: string) =>
  readMusic(new File([text], name), new AbortController().signal)

test('简化谱保留高声部、黑键、力度和歌词起点，独奏和弹唱等长', () => {
  const { solo, vocal } = song
  expect(solo.notes.map((n) => [n.key.midi, n.duration, n.touch])).toEqual([
    [61, 2, '轻弹'],
    [60, 2, '自然弹'],
    [67, 4, '稍用力'],
  ])
  expect(solo.notes[0]!.key.label).toBe('2')
  expect(vocal?.totalSlots).toBe(solo.totalSlots)
  expect(song.leadIn).toBe(1)
  const lyrics = lyricTimeline(song, '[00:01.00]出发\n[00:02.00]到达')
  expect(cueAt(lyrics, 0)?.words.join('')).toBe('出发')
  expect(cueAt(lyrics, 1)?.words.join('')).toBe('到达')
  for (const { touch, index } of solo.notes) {
    const guide = renderToStaticMarkup(
      <Guide
        score={solo}
        arrangement="solo"
        session={{ mode: 'demo', index, countIn: 0 }}
        speed={1}
        hints
      />,
    )
    expect(guide).toContain('data-touch="' + touch + '"')
  }
})

test('同一小节标出升记号和还原记号，单小节与不满页的末页都对称留白', () => {
  const score = buildSong({
    ...tune,
    melody: { ...melody, bars: Array(5).fill(melody.bars[0]) },
  }).solo
  for (const [data, first, perPage] of [
    [song.solo, 0, 2],
    [song.solo, 0, 4],
    [score, 4, 4],
  ] as const) {
    const html = renderToStaticMarkup(
      <Score title={tune.title} score={data} hints first={first} perPage={perPage} speed={1} />,
    )
    expect(html).toContain('♯')
    expect(html).toContain('♮')
    expect(html.match(/class="measure"/g)).toHaveLength(1)
    const gutter = 'style="flex:' + (perPage - 1) * 124 + '"'
    expect(html.indexOf(gutter)).toBeGreaterThan(-1)
    expect(html.indexOf(gutter)).toBeLessThan(html.indexOf('class="signature"'))
    expect(html.lastIndexOf(gutter)).toBeGreaterThan(html.lastIndexOf('</svg>'))
  }
})

test('示例曲谱可导入，歌词可以同传，拒绝空曲名和错误时间标记', async () => {
  const json = await read('sample.notes.json', decodeURIComponent(sample.split(',')[1]!))
  const words = await readWords(new File(['[00:00.00]早安'], '晨光.LRC'))
  expect(() => prepare(json, words)).not.toThrow()
  expect(() => prepare({ ...json, title: '《 》' }, '')).toThrow('曲名')
  expect(() => prepare(json, '[00:61.00]越界')).toThrow('时间标记')
  expect(() => prepare(json, '[10:00.00]越界')).toThrow('超出')
  const row = { id: 'local', song: buildSong(json), revision: 1, raw: '' }
  expect(lyricLabel(row)).toBe('无歌词')
  expect(lyricLabel({ ...row, raw: words })).toBe('有歌词')
})

test('删除提示只列出将移除的曲谱、歌词和音频', () => {
  const row = { id: 'test', song, raw: '', revision: 1 }
  expect(removalNote(row)).toContain('只从当前浏览器')
  expect(removalNote({ ...row, raw: '雨' })).toContain('编辑的歌词')
  expect(removalNote({ ...row, data: tune })).not.toMatch(/歌词|音频/)
  const data: Definition = { ...tune, format: '音频', melody }
  const audio = { ...row, data, song: buildSong(data) }
  expect(removalNote(audio)).toMatch(/曲谱.*音频/)
  expect(removalNote(audio)).not.toContain('歌词')
  expect(removalNote({ ...audio, raw: '雨' })).toMatch(/曲谱.*歌词.*音频/)
})

test('本地谱删除后刷新不再出现，保留内置示范并允许同名重新导入', () => {
  const example = defaults[0]!
  const local = { id: legacyKey(song), song, raw: '', revision: 0 }
  const catalog = [example, local]
  expect(canRemove(example)).toBe(false)
  expect(canRemove(local)).toBe(true)
  const edited = { id: local.id, revision: 1, raw: '旧歌词' }
  expect(restoreEntries(catalog, [edited]).rows[1]?.raw).toBe('旧歌词')

  const removed = { id: local.id, revision: 2, deleted: true as const, raw: '' }
  const { rows, invalid } = restoreEntries(catalog, [removed])
  expect(invalid).toBe(0)
  expect(rows).toEqual([example])
  const imported = { id: 'new', data: tune, raw: '', revision: 1 }
  const restored = restoreEntries(catalog, [removed, imported]).rows
  expect(restored).toHaveLength(2)
  expect(restored[1]).toMatchObject({ id: 'new', raw: '', song: { title: tune.title } })
  expect(canRemove(restored[1]!)).toBe(true)
})

test('旧库含唯一曲名索引时，同名曲目的歌词和标识仍各自独立', () => {
  const rows = [
    { id: 'old', name: '练习曲', data: tune, raw: '原有歌词', revision: 3 },
    { id: 'other', data: { ...tune, author: '练习' }, raw: '另填歌词', revision: 1 },
  ]
  const result = restoreEntries([], rows)
  expect(result.invalid).toBe(0)
  expect(result.rows.map(({ song, raw }) => [song.title, song.localId, raw])).toEqual([
    ['练习曲', 'old', '原有歌词'],
    ['练习曲', 'other', '另填歌词'],
  ])
})

test('拒绝空白、乱码、损坏、超限和超出琴键范围的导入', async () => {
  await expect(read('a.mp3', '')).rejects.toThrow('空')
  await expect(read('a.json', '{')).rejects.toThrow('JSON')
  await expect(read('a.json', 'x'.repeat(262145))).rejects.toThrow('256')
  await expect(read('a.exe', 'abc')).rejects.toThrow('识别')
  for (const text of ['   ', '\u0000', '\uFFFD', '字'.repeat(24000)]) {
    await expect(readWords(new File([text], 'a.txt'))).rejects.toThrow()
  }
  for (const midi of [20, 109, NaN]) {
    expect(() =>
      fromMelody({ bpm: 120, duration: 1, notes: [{ start: 0, end: 1, midi }] }),
    ).toThrow('音域')
  }
})

test('跨八度转换保留钢琴两端的真实音高', () => {
  const score = buildSong({
    ...tune,
    melody: fromMelody({
      bpm: 90,
      duration: 2,
      notes: [
        { start: 0, end: 1, midi: 21 },
        { start: 1, end: 2, midi: 108 },
      ],
    }),
  }).solo
  expect(score.notes.map((n) => n.key.midi)).toEqual([21, 108])
  expect(score.notes.map((n) => Math.sign(n.shift))).toEqual([-1, 1])
})

test.each([
  [undefined, '正在本机读取文件'],
  [0, '正在加载分轨模型'],
  [27, '正在本机分离声部'],
  [97, '正在识别音符与和弦'],
  [98, '正在核对主奏音高'],
  [99, '正在保留其他乐器伴奏'],
] as const)('导入阶段 %s 显示真实进度并保留取消入口', (progress, stage) => {
  const file = new File(['test'], '合奏.wav')
  const html = renderToStaticMarkup(
    <ImportProgress progress={progress} file={file} cancel={() => undefined} />,
  )
  expect(html).toContain(stage)
  expect(html).toContain('取消读取')
  expect(html).toContain(file.name)
  if (progress === undefined) expect(html).not.toContain('role="progressbar"')
  else {
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuemax="100"')
    expect(html).toContain('aria-valuenow="' + progress + '"')
  }
})

test('首个分片尚未到齐时显示实际收到的资源大小', () => {
  const html = renderToStaticMarkup(
    <ImportProgress
      progress={{ model: 0, received: 360000, total: 195383610 }}
      file={{ name: '练习.wav' }}
      cancel={() => undefined}
    />,
  )
  expect(html).toContain('正在加载分轨模型')
  expect(html).toContain('0.4 / 195.4 MB')
  expect(html).toContain('aria-valuenow="0"')
})

test('慢速采样显示下载量，整体进度继续向前并保留取消入口', () => {
  const html = renderToStaticMarkup(
    <ImportProgress
      progress={{ piano: { received: 4_515_977, total: 6_021_303 } }}
      file={{ name: '练习.wav' }}
      cancel={() => undefined}
    />,
  )
  expect(html).toContain('正在加载钢琴采样')
  expect(html).toContain('4.5 / 6 MB')
  expect(html).toContain('aria-valuenow="98"')
  expect(html).toContain('取消读取')
})

test('两处歌词入口都保留分行，兼容 GBK、UTF-16 和带 BOM 的 UTF-8', async () => {
  const decode = (...bytes: number[]) => readWords(new File([Uint8Array.from(bytes)], '练习.LRC'))
  expect(await decode(0xd6, 0xd0, 0xce, 0xc4)).toBe('中文')
  expect(await decode(255, 254, 45, 78, 135, 101)).toBe('中文')
  expect(await decode(254, 255, 78, 45, 101, 135)).toBe('中文')
  expect(await decode(239, 187, 191, 10, 97, 13, 10, 98)).toBe('\na\nb')
  const lrc = '[00:00]早安'
  expect(
    await decode(...Array.from(lrc).flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])),
  ).toBe(lrc)
  await expect(decode(239, 187, 191)).rejects.toThrow('为空')
  await expect(decode(255, 254, 65)).rejects.toThrow('另存')
  await expect(decode(255, 1, 13, 2)).rejects.toThrow('另存')
})

test('旧编号中已有摘要的歌词和删除标记只跟随对应文件，不借给同名曲目', () => {
  const oldId = legacyKey(song)
  const local = { id: 'one', fileKey: 'key-one', song, revision: 0, raw: '' }
  const other = { ...local, id: 'two', fileKey: 'key-two' }
  const stored = { id: oldId, fileKey: local.fileKey, revision: 2, raw: '原有歌词' }
  const both = restoreEntries([other, local], [stored])
  expect(both.rows.map((r) => [r.id, r.raw])).toEqual([
    ['two', ''],
    [oldId, '原有歌词'],
  ])
  expect(restoreEntries([other], [stored]).rows).toEqual([other])
  const removed = { ...stored, raw: '', deleted: true as const }
  expect(restoreEntries([other], [removed]).rows).toEqual([other])
  expect(restoreEntries([other, local], [removed]).rows).toEqual([other])
  expect(restoreEntries([local], [{ ...stored, fileKey: undefined }]).rows[0]?.raw).toBe('原有歌词')
  expect(restoreEntries([local, other], [{ ...stored, fileKey: undefined }]).rows).toEqual([
    local,
    other,
  ])
})
