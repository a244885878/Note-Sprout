import { afterEach, expect, test, vi } from 'vitest'
import { applyResult, enhanceHere, makeTask } from '../src/importer/native'
import { fileKey } from '../src/importer/fileKey'
import { recoverPcm } from '../src/transcribe/residual'
import { reviewImport } from '../src/importer/reviewImport'
import { runEnhancement } from '../src/importer/runEnhancement'
import { analysisVersion } from '../src/transcribe/version'
import { unpack, revise } from '../../../tools/converter/src/score'

vi.mock('../src/importer/pianoLevels', () => ({
  pianoLevels: async () => [-2300],
  pianoStrokes: async () => [{ attack: -23 }, { attack: -25 }],
}))
vi.mock('../src/transcribe/residual', () => ({
  recoverPcm: vi.fn(async () => new ArrayBuffer(11026)),
}))
vi.mock('../src/importer/runEnhancement', () => ({ runEnhancement: vi.fn() }))

const file = new File(['音频'], '测试.wav')
const band = new Blob(['伴奏'])
const signal = new AbortController().signal
const automatic = {
  title: '练习',
  author: '',
  format: 'JSON' as const,
  backing: true,
  sheet: {
    bpm: 120,
    sections: [{ name: '练习', bars: ['C 12345671'] }],
    vocalAnalysis: analysisVersion,
    phrasing: [[0, 200, 60, 75]],
    expression: [null],
  },
}

const progress = vi.fn()
const worker = vi.mocked(runEnhancement)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

test('落键提前或延后时逐帧对齐原音，首尾补值不读入相邻音符的曲线', async () => {
  const curve = {
    step: 0.01,
    cents: Array.from({ length: 10 }, (_, i) => i),
    levels: Array(10).fill(0.75),
    brightness: Array(10).fill(45),
    backingDb: -25,
  }
  const input = {
    ...automatic,
    sheet: {
      ...automatic.sheet,
      phrasing: [
        [0, 100, 60, 75],
        [100, 200, 60, 70],
      ],
      expression: [curve, curve],
    },
  }
  for (const start of [90, 110]) {
    worker.mockResolvedValueOnce([
      [60, 75, start - 8, 0],
      [60, 70, 200, start],
    ])
    const result = await reviewImport(input, file, band, signal, progress)
    expect(result.data).toMatchObject({ sheet: { performanceVersion: 2 } })
    const track = result.preview.solo.demo!
    expect(track[0]!.seconds).toBeCloseTo((start - 8) / 1000)
    expect(track[1]!.start).toBeCloseTo(start / 1000)
    expect(track[1]!.expression?.cents).toEqual(
      start === 90 ? [0, ...curve.cents] : curve.cents.slice(1),
    )
    expect(track[1]!.expression?.levels).toHaveLength((200 - start) / 10)
  }
  expect(input.sheet.phrasing[1]![0]).toBe(100)
})

test('拒绝伪造的首尾、过大移位、重叠、混合列数，导入回到原谱', async () => {
  const input = {
    ...automatic,
    sheet: {
      ...automatic.sheet,
      phrasing: [
        [0, 100, 60, 75],
        [100, 200, 60, 70],
      ],
      expression: [null, null],
    },
  }
  for (const rows of [
    [
      [60, 75, 100, 1],
      [60, 70, 200, 100],
    ],
    [
      [60, 75, 100, 0],
      [60, 70, 199, 100],
    ],
    [
      [60, 75, 100, 0],
      [60, 70, 200, 121],
    ],
    [
      [60, 75, 110, 0],
      [60, 70, 200, 100],
    ],
    [
      [60, 75, 95, 0],
      [60, 70, 200],
    ],
    [
      [60, 75, 95, 0],
      [60, 70, 200, 99.5],
    ],
  ]) {
    worker.mockResolvedValueOnce(rows)
    const outcome = await reviewImport(input, file, band, signal, progress)
    expect(outcome.data).toBe(input)
    expect(outcome).toHaveProperty('fallback', true)
  }
})

test('导入自动复核一次，试听和保存使用同一份复核结果', async () => {
  worker.mockResolvedValueOnce([[61, 78, 200]])
  const result = await reviewImport(automatic, file, band, signal, progress)
  expect(worker).toHaveBeenCalledTimes(1)
  expect(progress).toHaveBeenCalledOnce()
  expect(result.data).toMatchObject({ sheet: { nativeVersion: 1, phrasing: [[0, 200, 61, 78]] } })
  expect(result.preview.solo.demo?.[0]).toMatchObject({ midi: 61, velocity: 78 })
  expect(result).not.toHaveProperty('fallback')
  expect(automatic.sheet.phrasing).toEqual([[0, 200, 60, 75]])
})

test('网页声部复核仅接受收窄跳进的换键，旧版文件任务拒绝同一调整', async () => {
  const notes = [61, 60, 67, 66, 65].map((k, i) => [i * 200, i * 200 + 200, k, 70])
  const v1 = {
    ...automatic,
    sheet: { ...automatic.sheet, phrasing: notes, expression: notes.map(() => null) },
  }
  const data = {
    ...v1,
    sheet: { ...v1.sheet, nativeVersion: 1, nativeKey: '3'.repeat(64), performanceVersion: 1 },
  }
  const rows = notes.map(([a, b, k, v]) => [k!, v!, b!, a!])
  const replace = (row: number[]) => rows.map((item, i) => (i === 2 ? row : item))
  const attempt = (row: number[]) => {
    vi.mocked(recoverPcm).mockResolvedValueOnce(new ArrayBuffer(44100))
    worker.mockResolvedValueOnce(replace(row))
    return enhanceHere(data, file, band, signal)
  }
  const ok = await attempt([63, 70, 600, 400])
  expect(ok.data.sheet.phrasing[2]).toEqual([400, 600, 63, 70])
  expect(ok).toMatchObject({ pitchChanges: 1, touchChanges: 0 })
  for (const row of [
    [64, 71, 600, 400],
    [63, 70, 590, 400],
    [63, 70, 600, 410],
    [70, 70, 600, 400],
    [61, 70, 600, 400],
    [63, 70, 600],
  ]) {
    await expect(attempt(row)).rejects.toThrow('范围')
  }
  const payload = {
    version: 1,
    source: await fileKey(file, signal),
    score: await fileKey(new Blob([JSON.stringify(notes)]), signal),
    notes: replace([63, 70, 600, 400]).map((row) => row.slice(0, 3)),
  }
  const result = new File([JSON.stringify(payload)], 'test.nsresult')
  await expect(applyResult(v1, file, result, signal)).rejects.toThrow('范围')
  expect(data.sheet.phrasing[2]).toEqual([400, 600, 67, 70])
})

test('手工谱、器乐谱、已复核谱、无分轨的输入直接通过', async () => {
  for (const patch of [{ title: '手动' }, { instrumental: true }, { nativeVersion: 1 }]) {
    const data = { ...automatic, sheet: { ...automatic.sheet, ...patch } }
    expect((await reviewImport(data, file, band, signal, progress)).data).toBe(data)
  }
  await reviewImport(automatic, file, undefined, signal, progress)
  expect(worker).not.toHaveBeenCalled()
  expect(progress).not.toHaveBeenCalled()
})

test('转谱格与复核轨同步，修改邻格或 BPM 不会还原旧音，伴奏保持不变', async () => {
  const bar = {
    symbol: 'C/G',
    pitches: [60, 0, null, null, null, null, null, null],
    strengths: [75, 1],
  }
  const data = {
    ...automatic,
    sheet: { ...automatic.sheet, sections: [{ name: '练习', bars: [bar] }] },
  }
  worker.mockResolvedValueOnce([[61, 78, 200]])
  const { preview } = await reviewImport(data, file, band, signal, progress)
  const draft = unpack(preview)
  expect(draft.bars[0]?.chords).toEqual(['C', 'G'])
  expect(draft.bars[0]?.slots[0]).toEqual({ midi: 61, velocity: 78 })
  const bars = structuredClone(draft.bars)
  bars[0]!.slots[4] = { midi: 65, velocity: 60 }
  expect(revise(draft, { bars }, 0).phrasing?.[0]).toEqual([0, 250, 61, 78])
  expect(revise(draft, { bpm: 100 }, 0).bars[0]?.slots[0]?.midi).toBe(61)
  expect(bar.pitches[0]).toBe(60)
})

test('运行失败或输出越界保留分轨谱，取消整个导入时不会切到普通谱', async () => {
  worker.mockRejectedValueOnce(new Error()).mockResolvedValueOnce([[61, 100, 200]])
  for (let i = 0; i < 2; i++) {
    const result = await reviewImport(automatic, file, band, signal, progress)
    expect(result).toMatchObject({ data: automatic, fallback: true })
    expect(result.preview.solo.demo?.[0]?.midi).toBe(60)
  }
  const controller = new AbortController()
  worker.mockImplementationOnce(async () => {
    controller.abort()
    return [[60, 72, 200]]
  })
  await expect(
    reviewImport(automatic, file, band, controller.signal, progress),
  ).rejects.toMatchObject({ name: 'AbortError' })
})

test('网页内处理无需跨文件摘要，缺少摘要时仍拒绝桌面文件交换', async () => {
  vi.stubGlobal('crypto', {})
  worker.mockResolvedValueOnce([[60, 78, 200]])
  const result = await reviewImport(automatic, file, band, signal, progress)
  expect(result.data).toMatchObject({ sheet: { nativeVersion: 1 } })
  await expect(makeTask(automatic, file, band, signal)).rejects.toThrow('HTTPS')
  const wrong = new File([JSON.stringify({ version: 1, notes: [[60, 78, 200]] })], 'wrong.nsresult')
  await expect(applyResult(automatic, file, wrong, signal)).rejects.toThrow('HTTPS')
})
