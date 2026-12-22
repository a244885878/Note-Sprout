import { expect, test } from 'vitest'
import { convert, pack, unpack } from '../../../../tools/converter/src/score'
import { arrange } from '../../src/library/arrangement'
import { buildSong } from '../../src/importer/definition'
import { readMusic } from '../../src/importer/read'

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
