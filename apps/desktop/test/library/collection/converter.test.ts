import { expect, test } from 'vitest'
import { convert, pack, unpack } from '../../../../../tools/converter/src/score'
import { arrange } from '../../../src/library/score/arrangement'
import { buildSong } from '../../../src/importer/files/definition'
import { readMusic } from '../../../src/importer/files/read'

function example() {
  return convert(
    {
      bpm: 120,
      duration: 3,
      notes: [
        { midi: 21, velocity: 50, start: 1, end: 1.5 },
        { midi: 61, velocity: 83, start: 1.5, end: 2 },
        { midi: 108, velocity: 118, start: 2, end: 3 },
      ],
    },
    '测试谱',
  )
}
test('导出后从音芽导入，保留黑键、跨八度、力度、分拍和弦和歌词', async () => {
  const draft = example()
  const first = draft.bars[0]!
  first.lyric = '树荫'
  first.chords = ['Em', 'G']
  first.slots[2]!.velocity = 91
  const file = new File([JSON.stringify(pack(draft))], 'scale.notes.json')
  const value = buildSong(await readMusic(file, new AbortController().signal))
  expect(value.solo.notes.map((n) => [n.key.midi, n.velocity, n.duration])).toEqual([
    [21, 50, 2],
    [61, 91, 2],
    [108, 118, 4],
  ])
  expect(pack(draft).sections[0]!.lyrics).toEqual(['树荫'])
  expect(value.harmony?.[0]).toMatchObject({ chords: ['Em', 'G'], lyric: '树荫' })
  expect(value.leadIn).toBe(1)
  expect(value.vocal?.totalSlots).toBe(value.solo.totalSlots)
})
test('兼容旧式简谱，保留副歌并给长段落分页', () => {
  const score = arrange({
    title: '节奏',
    author: '测试',
    bpm: 80,
    sections: [{ name: '重复', chorus: true, bars: ['F/G 12345-3-'] }],
  })
  const draft = unpack(score)
  draft.bars = Array(66).fill(draft.bars[0])
  const data = pack(draft)
  expect(data.sections.map((x) => x.bars.length)).toEqual([64, 2])
  expect(arrange(data).harmony[65]).toEqual(score.harmony[0])
})
test('拒绝超出音域、不完整小节、非法和弦和无效力度', () => {
  const sheet = pack(example())
  const first = sheet.sections[0]!.bars[0]!
  for (const patch of [
    { symbol: 'A/G/Z' },
    { strengths: [20, 50] },
    { strengths: [1, 80, 200] },
    { pitches: [20, null, 61, null, 108, null, null, null] },
    { pitches: [null, 60, 61, null, 108, null, null, null] },
    { pitches: [60, 61, 62] },
  ]) {
    expect(() =>
      arrange({ ...sheet, sections: [{ name: '测试', bars: [{ ...first, ...patch }] }] }),
    ).toThrow()
  }
})

test('五分钟密集谱在 256 KB 内保留钢琴表情与力度，重新导入仍使用分轨音色', async () => {
  const draft = unpack(
    arrange({
      title: '练习',
      author: '测试',
      bpm: 120,
      sections: [{ name: '重复', bars: ['C 11111111'] }],
    }),
  )
  draft.bars = Array(150).fill(draft.bars[0])
  draft.phrasing = Array.from({ length: 1200 }, (_, i) => [250 * i, 250 * (i + 1), 60, 72])
  draft.expression = draft.phrasing.map(() => ({
    step: 0.01,
    cents: Array(25).fill(-12),
    levels: Array(25).fill(0.75),
    brightness: Array(25).fill(42),
    backingDb: -28,
    pianoDipDb: 2.2,
    pianoAccentDb: -0.18,
    pianoBalanceDb: 1.25,
    pianoDampDb: 1.48,
  }))
  const file = new File([JSON.stringify(pack(draft))], 'long.notes.json')
  expect(file.size).toBeLessThanOrEqual(262144)
  const song = buildSong(await readMusic(file, new AbortController().signal))
  expect(song.solo.demo).toHaveLength(1200)
  expect(song.solo.demo!.every((n) => n.expression?.brightness?.length)).toBe(true)
  expect(song.solo.demo!.at(-1)!.expression).toMatchObject({
    backingDb: -28,
    pianoDipDb: 2.2,
    pianoAccentDb: -0.18,
    pianoBalanceDb: 1.25,
    pianoDampDb: 1.48,
  })
})

test('长谱优先无损保存 10 毫秒的元音、收声和同键力度，保留手改小节的空位', async () => {
  const draft = unpack(
    arrange({
      title: '连续击键',
      author: '测试',
      bpm: 120,
      sections: [{ name: '练习', bars: ['C 11111111'] }],
    }),
  )
  draft.bars = Array(80).fill(draft.bars[0])
  draft.phrasing = Array.from({ length: 640 }, (_, i) => [250 * i, 250 * (i + 1), 60, 72])
  const curve = {
    step: 0.01,
    cents: Array(25).fill(-12),
    levels: Array.from({ length: 25 }, (_, i) => (i === 23 ? 0.28 : 0.75)),
    brightness: Array(25).fill(42),
    backingDb: -28,
    pianoDipDb: 2.2,
    pianoAccentDb: -0.18,
    pianoBalanceDb: 1.25,
    pianoDampDb: 1.48,
  }
  draft.expression = draft.phrasing.map((_, i) =>
    i === 2 ? null : i % 2 ? { ...curve, pianoJoinDb: 0.82 } : curve,
  )
  const file = new File([JSON.stringify(pack(draft))], 'dense.notes.json')
  expect(file.size).toBeLessThanOrEqual(262144)
  const song = buildSong(await readMusic(file, new AbortController().signal))
  const next = unpack(song)
  expect(next.phrasing).toEqual(draft.phrasing)
  expect(next.expression?.[0]?.step).toBe(0.01)
  expect(next.expression).toEqual(draft.expression)
  expect(JSON.stringify(pack(next))).toBe(await file.text())
})

test('极密的六分钟以内曲谱在舍弃整条表情前，优先保留元音与轻重', async () => {
  const draft = unpack(
    arrange({
      title: '练习',
      author: '测试',
      bpm: 120,
      sections: [{ name: '重复', bars: ['C 11111111'] }],
    }),
  )
  draft.bars = Array(168).fill(draft.bars[0])
  draft.phrasing = Array.from({ length: 2800 }, (_, i) => [120 * i, 120 * (i + 1), 60, 72])
  draft.expression = draft.phrasing.map((_, i) =>
    i === 2
      ? null
      : {
          step: 0.01,
          cents: Array(12).fill(-12),
          levels: Array(12).fill(0.75),
          brightness: Array(12).fill(42),
          backingDb: -28,
          pianoDipDb: 2.2,
          pianoAccentDb: -0.18,
          pianoJoinDb: i % 2 ? 0.82 : undefined,
          pianoBalanceDb: -1.23,
          pianoDampDb: -2.13,
        },
  )
  const file = new File([JSON.stringify(pack(draft))], 'fast.notes.json')
  expect(file.size).toBeLessThanOrEqual(262144)
  const next = unpack(buildSong(await readMusic(file, new AbortController().signal)))
  expect(next.phrasing).toEqual(draft.phrasing)
  expect(next.expression?.filter(Boolean)).toHaveLength(2799)
  expect(next.expression?.[2]).toBeNull()
  expect(next.expression?.at(-1)).toMatchObject({
    backingDb: -28,
    pianoDipDb: 2.2,
    pianoAccentDb: -0.18,
    pianoJoinDb: 0.82,
  })
  expect(JSON.stringify(pack(next))).toBe(await file.text())
})
