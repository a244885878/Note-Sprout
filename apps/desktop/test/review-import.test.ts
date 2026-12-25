import { afterEach, expect, test, vi } from 'vitest'
import { applyResult, makeTask } from '../src/importer/native'
import { reviewImport } from '../src/importer/reviewImport'
import { runEnhancement } from '../src/importer/runEnhancement'
import { analysisVersion } from '../src/transcribe/version'
import { unpack, revise } from '../../../tools/converter/src/score'

vi.mock('../src/importer/pianoLevels', () => ({ pianoLevels: async () => [-2300] }))
vi.mock('../src/transcribe/residual', () => ({ recoverPcm: async () => new ArrayBuffer(11026) }))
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
