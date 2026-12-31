import { expect, it } from 'vitest'
import { analyzeSyllables } from '../../../electron/renderer/vocals/workers/syllableCore'
import {
  applyGroups,
  compatible,
  groups,
  type SyllableTask,
} from '../../../electron/renderer/vocals/workers/syllables'
import { revisedScore, type Score } from '../../../electron/renderer/vocals/analysis/changes'
import { readExpression } from '../../../src/library/score/expression'
import { curves, glide, voice } from '../../band/recordingFixture'

function example(conflict = false): SyllableTask {
  const notes: SyllableTask['notes'] = [
    [0, 200, 57, 70],
    [200, 600, 57, 80],
    [600, 800, 57, 72],
    [1100, 1245, 60, 72],
    [1250, 1518, 61, 67],
  ]
  const expression = curves(notes)
  expression[1]!.brightness = Array.from({ length: 40 }, (_, i) => (i >= 20 ? 85 : 15))
  expression[1]!.pianoDipDb = 4
  const pcm = new Int16Array(22050 * 2)
  for (let i = 0; i < 22050; i++) {
    const p = (2 * Math.PI * 220 * (i + 1)) / 22050
    pcm[i] = 4000 * (Math.sin(p) + (i >= 8820 ? 0.7 : 0.05) * Math.sin(5 * p))
  }
  pcm.set(new Int16Array(voice(glide)), 22050)
  return {
    pcm: pcm.buffer,
    notes,
    curves: expression.map((x, i) => (i === 2 && !conflict ? null : x)),
    bpm: 150,
  }
}
it('元音换字和滑入合音都以原谱为基准，单独选用和倒序选用保持其他音不变', async () => {
  const source = example()
  const saved = structuredClone(source)
  const items = await analyzeSyllables(source)
  expect(items.map((g) => [g.index, g.span, g.shape, g.repeated])).toEqual([
    [1, 1, '拆音', true],
    [3, 2, '合音', false],
  ])
  const a = applyGroups(source, items.slice(0, 1))
  expect(a.notes).toHaveLength(6)
  expect(a.notes.slice(3)).toEqual(source.notes.slice(2))
  expect(a.notes[2]![0] - a.notes[1]![1]).toBe(7)
  const b = applyGroups(source, items.slice(1))
  expect(b.notes).toHaveLength(4)
  expect(b.notes.at(-1)).toEqual([1100, 1518, 61, 70])
  const both = applyGroups(source, items.reverse())
  expect(both.notes).toHaveLength(5)
  expect(both.curves).toHaveLength(5)
  for (const i of [1, 2, 4]) {
    const [start, stop] = both.notes[i]!
    expect(readExpression(both.curves[i], stop - start)).toBeDefined()
  }
  expect(source).toEqual(saved)
})
it('同一长音的两种拆法相差 15 毫秒时不靠先后次序选择，保留其他独立建议', async () => {
  const items = await analyzeSyllables(example(true))
  expect(items.map((n) => n.shape)).toEqual(['合音'])
  expect(compatible([items, items])).toEqual(items)
  const source = example()
  expect(() => applyGroups(source, [items[0]!, items[0]!])).toThrow()
})
it('静音、缺少逐音曲线和低速谱不产生建议', async () => {
  const s = example()
  for (const input of [
    { pcm: new ArrayBuffer(s.pcm.byteLength) },
    { curves: s.curves.map(() => null) },
    { bpm: 50 },
  ])
    expect(await analyzeSyllables({ ...s, ...input })).toEqual([])
})
it('另存后表情与示范一一对应，保留练习谱、歌词和原始分组', async () => {
  const source = example()
  const sheet = {
    bpm: 150,
    sections: [{ bars: ['C 1-------'], lyrics: ['测试'] }],
    phrasing: source.notes,
    expression: source.curves,
  }
  const data: Score = { title: '原谱', author: '音芽', format: 'JSON', sheet }
  const before = structuredClone(data)
  const items = await analyzeSyllables(source)
  const copy = revisedScore(data, source.notes, [items[1]!], '修订', false)
  expect(copy.sheet.sections).toEqual(sheet.sections)
  expect(copy.sheet.phrasing).toHaveLength(4)
  expect(copy.sheet.expression).toHaveLength(4)
  expect(data).toEqual(before)
  expect(() =>
    groups(source.notes, { notes: source.notes.slice(1), curves: source.curves.slice(1) }),
  ).toThrow()
  expect(() => applyGroups(source, [{ ...items[1]!, curves: [] }])).toThrow()
})
