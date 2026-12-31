import { expect, it } from 'vitest'
import {
  hasPiano,
  numberSources,
  report,
  result,
  summarize,
  validMarks,
} from '../../../electron/renderer/compare/listening/results'

const solo = { pick: 0, reversed: false, ensemble: false, marks: { a: 8, b: 6.5 } }
const clip = { piano: 'resonance' as const, start: 42, duration: 12, values: { trimDb: -0.432 } }

it('分开统计两个随机顺序，未打分的选择不计入平均分', () => {
  const rows = [
    result(solo, clip, { song: 1 }),
    result({ ...solo, reversed: true }, clip, { song: 1 }),
    result({ ...solo, pick: 2, marks: {} }, clip, { song: 2 }),
    result({ ...solo, ensemble: true }, clip, { song: 1 }),
    result(solo, clip, { key: 60 }),
    result(solo, { ...clip, piano: 'layers' }, { key: 60, bank: 1 }),
    result(solo, { ...clip, piano: 'layers' }, { key: 60, bank: 2 }),
  ]
  expect(rows[0]).toMatchObject({ winner: 'reference', referenceScore: 8, versionA: '原生原声' })
  expect(rows[1]).toMatchObject({ winner: 'candidate', referenceScore: 6.5, versionA: '琴弦共鸣' })
  const groups = summarize(rows)
  expect(groups).toHaveLength(5)
  expect(groups[0]).toMatchObject({
    songs: 2,
    votes: 3,
    referenceWins: 1,
    candidateWins: 1,
    ties: 1,
    scored: 2,
    referenceMean: 7.25,
    candidateMean: 7.25,
  })
  expect(groups[1]).toMatchObject({ mix: '合奏', votes: 1 })
  expect(groups[2]).toMatchObject({ kind: '试键', songs: 0 })
})

it('只导出编号和听评所需的字段，曲谱、歌词和录音不进入记录', () => {
  const id = numberSources()
  const input = {
    ...clip,
    title: '不能导出',
    lyric: '个人歌词',
    events: [{ midi: 75 }],
    pcm: new Uint8Array(4),
  }
  expect(id(input)).toBe(id(input))
  expect(id({ ...input })).not.toBe(id(input))
  const raw = report([result(solo, input, { song: id(input) })])
  expect(raw).not.toMatch(/不能导出|个人歌词|events|lyric|midi|pcm/)
  expect(JSON.parse(raw).records[0]).toMatchObject({ song: 1, trimDb: -0.43 })
})

it('允许跳过评分，拒绝单边分数和越界数值', () => {
  expect(validMarks({})).toBe(true)
  expect(validMarks({ a: 0, b: 10 })).toBe(true)
  for (const marks of [
    { a: 4 },
    { b: 7 },
    { a: Number.NaN, b: 2 },
    { a: 11, b: 2 },
    { a: 2, b: -1 },
  ]) {
    expect(validMarks(marks)).toBe(false)
    expect(() => result({ ...solo, marks }, clip, { song: 1 })).toThrow()
  }
})

it('只检查当前区间实际琴声，空白、微小残余与伴奏都不计入', () => {
  const pcm = new Float32Array(48000)
  pcm[0] = 0.000001
  pcm[24001] = -0.05
  expect(hasPiano(pcm, 0, 0.25)).toBe(false)
  expect(hasPiano(pcm, 0.25, 0.4)).toBe(true)
  expect(hasPiano(pcm, 0.45, 0.8)).toBe(false)
})
