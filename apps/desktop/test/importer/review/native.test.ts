import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { applyResult, canEnhance, makeTask } from '../../../src/importer/enhance/native'
import { enhancedKey } from '../../../src/importer/files/fileKey'
import { demoTrack, readPhrasing } from '../../../src/library/score/phrasing'
import { analysisVersion } from '../../../src/transcribe/pipeline/version'

vi.mock('../../../src/transcribe/layers/residual', () => ({
  recoverPcm: async () => {
    const pcm = new DataView(new ArrayBuffer(6615 * 2))
    pcm.setInt16(0, 32767, true)
    pcm.setInt16(2, -8192, true)
    return pcm.buffer
  },
}))
vi.mock('../../../src/importer/performance/pianoLevels', () => ({
  pianoLevels: async () => [-1800, -2000],
}))

const phrasing = [
  [0, 100, 48, 80],
  [130, 260, 60, 77],
]
const base = {
  title: '私有测试',
  author: '匿名',
  format: 'JSON' as const,
  backing: true,
  sheet: {
    phrasing,
    vocalAnalysis: analysisVersion,
    expression: [10, 13].map((n, i) => ({
      step: 0.01,
      cents: Array<number>(n).fill(i ? 75 : 9),
      levels: Array<number>(n).fill(1),
      brightness: Array<number>(n).fill(45),
      backingDb: -20,
    })),
  },
}
const original = new Blob(['private-audio'])
const signal = new AbortController().signal
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const expected = {
  source: digest('private-audio'),
  score: digest(JSON.stringify(phrasing)),
  version: 1,
  notes: [
    [60, 79, 130],
    [61, 77, 260],
  ],
}
const result = (changes: object = {}) =>
  new File([JSON.stringify({ ...expected, ...changes })], '本机.nsresult')

test('任务头限定字段，测量结果和小端残差不包含文件信息', async () => {
  const task = await makeTask(base, original, new Blob(), signal)
  const raw = await task.arrayBuffer()
  expect(new TextDecoder().decode(raw.slice(0, -13230))).toBe(
    [
      'NOTESPROUT-1',
      expected.source,
      expected.score,
      '2 6615',
      '0 100 48 80 -1800',
      '130 260 60 77 -2000',
      '',
    ].join('\n'),
  )
  const pcm = new DataView(raw, raw.byteLength - 13230)
  expect(pcm.getInt16(0, true)).toBe(32767)
  expect(pcm.getInt16(2, true)).toBe(-8192)
})

test('增强不改原谱、起点或相对八度曲线，小音程移除已有偏移并延展连奏', async () => {
  const before = structuredClone(base)
  const next = await applyResult(base, original, result(), signal)
  expect(next.pitchChanges).toBe(2)
  expect(next.touchChanges).toBe(1)
  expect(canEnhance(next.data)).toBe(false)
  const events = demoTrack(readPhrasing(next.data.sheet.phrasing, 1)!, next.data.sheet.expression)
  expect(events.map((n) => [n.start, n.midi, n.velocity])).toEqual([
    [0, 60, 79],
    [0.13, 61, 77],
  ])
  expect(events[0]!.expression?.cents).toEqual(Array<number>(13).fill(9))
  expect(events[0]!.expression?.brightness).toHaveLength(13)
  expect(events[0]!.expression?.backingDb).toBe(-20)
  expect(events[1]!.expression?.cents).toEqual(Array<number>(13).fill(0))
  expect(base).toEqual(before)
})

test('拒绝错曲、旧谱、过期、截断、越界和取消后返回的结果', async () => {
  for (const change of [
    { source: 'wrong' },
    { score: 'wrong' },
    { version: 2 },
    { notes: [] },
    ...[
      [60, 79, 131],
      [55, 80, 100],
      [48, 95, 100],
      [48, 81, 99],
      [48, 81.5, 100],
    ].map((row) => ({ notes: [row, expected.notes[1]] })),
    { notes: [expected.notes[0], [60, 77, 261]] },
  ])
    await expect(applyResult(base, original, result(change), signal)).rejects.toThrow()
  for (const bad of [
    new File(['{}'], 'x.txt'),
    new File(['{'], 'x.nsresult'),
    new File([new Uint8Array(1048577)], 'x.nsresult'),
  ])
    await expect(applyResult(base, original, bad, signal)).rejects.toThrow()
  const pending = new AbortController()
  const read = applyResult(base, original, result(), pending.signal)
  pending.abort()
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  expect((await applyResult(base, original, result(), signal)).pitchChanges).toBe(2)
})

test('手工谱、旧版和器乐谱不开放增强', async () => {
  for (const attrs of [
    { title: '已校谱' },
    { vocalAnalysis: 'old' },
    { instrumental: true },
    { expression: [] },
  ]) {
    const other = { ...base, sheet: { ...base.sheet, ...attrs } }
    expect(canEnhance(other)).toBe(false)
    await expect(applyResult(other, original, result(), signal)).rejects.toThrow()
  }
  expect(canEnhance({ ...base, backing: false })).toBe(false)
})

test('同一增强结果改名重存仍能识别，另一组力度可以区别', async () => {
  const key = async (file: File) =>
    enhancedKey((await applyResult(base, original, file, signal)).data)
  const first = await key(result())
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  expect(await key(new File([result()], '改名.nsresult'))).toBe(first)
  expect(
    await key(
      result({
        notes: [
          [60, 80, 130],
          [61, 77, 260],
        ],
      }),
    ),
  ).not.toBe(first)
  expect(enhancedKey(base)).toBeUndefined()
})
