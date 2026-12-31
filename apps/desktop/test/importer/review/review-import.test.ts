import { afterEach, expect, test, vi } from 'vitest'
import { applyResult, enhanceHere, makeTask } from '../../../src/importer/enhance/native'
import { fileKey } from '../../../src/importer/files/fileKey'
import { recoverPcm } from '../../../src/transcribe/layers/residual'
import { createReviewRetry, reviewImport } from '../../../src/importer/enhance/reviewImport'
import { prepareGrand } from '../../../src/piano/sound/grand'
import { pianoStrokes } from '../../../src/importer/performance/pianoLevels'
import * as recording from '../../../src/band/recording/recordingPcm'
import { runEnhancement } from '../../../src/importer/enhance/runEnhancement'
import { analysisVersion } from '../../../src/transcribe/pipeline/version'
import { rebuildVoice } from '../../../src/transcribe/pipeline/restore'
import * as music from '../../../src/importer/files/read'
import { unpack, revise, read } from '../../../../../tools/converter/src/score'

vi.mock('../../../src/importer/performance/pianoLevels', () => ({
  pianoLevels: async () => [-2300],
  pianoStrokes: vi.fn(async () => [{ attack: -23 }, { attack: -25 }]),
}))
vi.mock('../../../src/piano/sound/grand', async (actual) => ({
  ...(await actual<typeof import('../../../src/piano/sound/grand')>()),
  prepareGrand: vi.fn(async () => true),
}))
vi.mock('../../../src/transcribe/layers/residual', () => ({
  recoverPcm: vi.fn(async () => new ArrayBuffer(11026)),
}))
vi.mock('../../../src/importer/enhance/runEnhancement', () => ({ runEnhancement: vi.fn() }))
vi.mock('../../../src/transcribe/pipeline/restore', () => ({ rebuildVoice: vi.fn() }))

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

test('只在需要实录钢琴时等到下载完成，中断后保留原谱，不写入错误的主奏补偿', async () => {
  const input = {
    ...automatic,
    sheet: {
      ...automatic.sheet,
      expression: [
        {
          step: 0.01,
          cents: Array(20).fill(0),
          levels: Array(20).fill(1),
          brightness: Array(20).fill(45),
          backingDb: -25,
        },
      ],
    },
  }
  const loading = vi.mocked(prepareGrand)
  loading.mockResolvedValueOnce(false)
  const result = await reviewImport(input, file, band, signal, progress)
  expect(loading).toHaveBeenCalledWith(signal, expect.objectContaining({ waitForDownload: true }))
  expect(worker).not.toHaveBeenCalled()
  expect(result).toMatchObject({ data: input, fallback: true })
  expect(progress).not.toHaveBeenCalledWith('review')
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
    expect(result.data).toMatchObject({ sheet: { performanceVersion: 6 } })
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

test('校准和复听共用同一份伴奏与最终字头，第一遍中断就不再复听或写回', async () => {
  const curve = {
    step: 0.01,
    cents: Array(10).fill(0),
    levels: Array(10).fill(1),
    brightness: Array(10).fill(32),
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
  const keys = [
    [60, 75, 102, 0],
    [60, 70, 200, 110],
  ]
  const samples = new DataView(new ArrayBuffer(22050 * 4))
  const load = vi.spyOn(recording, 'readBacking').mockResolvedValue(samples)
  const strokes = vi.mocked(pianoStrokes)
  try {
    worker.mockResolvedValueOnce(keys)
    const reviewed = await enhanceHere(input, file, band, signal)
    expect(load).toHaveBeenCalledExactlyOnceWith(band)
    expect(strokes).toHaveBeenCalledTimes(2)
    for (const [track, , , pcm] of strokes.mock.calls) {
      expect(pcm).toBe(samples)
      expect(track[1]![0]).toBe(110)
      expect(track).toEqual(reviewed.data.sheet.phrasing)
    }
    expect(strokes.mock.calls[0]![1]).not.toEqual(strokes.mock.calls[1]![1])
    expect(input.sheet.expression[0]).not.toHaveProperty('pianoBalanceDb')
    strokes.mockClear()
    const controller = new AbortController()
    worker.mockResolvedValueOnce(keys)
    strokes.mockImplementationOnce(async () => {
      controller.abort()
      return [{ attack: -23 }, { attack: -25 }]
    })
    await expect(enhanceHere(input, file, band, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(strokes).toHaveBeenCalledOnce()
    expect(input.sheet.expression[0]).not.toHaveProperty('pianoBalanceDb')
  } finally {
    load.mockRestore()
  }
})

test('重新识别得到相同落键时可另存新校准，反复识别同一版本仍能去重', async () => {
  const source = await fileKey(file, signal)
  const phrasing = [
    [0, 100, 60, 75],
    [100, 200, 60, 70],
  ]
  const curve = {
    step: 0.01,
    cents: Array(10).fill(0),
    levels: Array(10).fill(1),
    brightness: Array(10).fill(32),
    backingDb: -25,
  }
  const input = {
    ...automatic,
    sheet: { ...automatic.sheet, phrasing, expression: [curve, curve] },
  }
  const score = await fileKey(new Blob([JSON.stringify(phrasing)]), signal)
  const original = await fileKey(new Blob([JSON.stringify([source, score, phrasing])]), signal)
  const load = vi.spyOn(recording, 'readBacking')
  async function identify() {
    worker.mockResolvedValueOnce([
      [60, 75, 100, 0],
      [60, 70, 200, 100],
    ])
    return (await enhanceHere(input, file, band, signal)).data.sheet.nativeKey
  }
  try {
    load.mockResolvedValueOnce(undefined)
    expect(await identify()).toBe(original)
    load.mockResolvedValue(new DataView(new ArrayBuffer(22050 * 4)))
    const recalibrated = await identify()
    expect(recalibrated).not.toBe(original)
    expect(await identify()).toBe(recalibrated)
  } finally {
    load.mockRestore()
  }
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

test('转谱工具复核失败后只重试复核，取消、再次失败都保留初稿和同一条伴奏', async () => {
  const recognize = vi.spyOn(music, 'readMusic').mockImplementationOnce(async (_, __, options) => {
    options!.store(band)
    return automatic
  })
  try {
    worker.mockRejectedValueOnce(new Error('暂时离线'))
    const input = await read(file, signal, 'song', progress)
    expect(input.retryReview).toBeTypeOf('function')
    expect(input.backing).toBe(band)
    const controller = new AbortController()
    controller.abort()
    await expect(input.retryReview!(controller.signal, progress)).rejects.toMatchObject({
      name: 'AbortError',
    })
    worker.mockRejectedValueOnce(new Error('断网'))
    const backup = await input.retryReview!(signal, progress)
    expect(backup.retryReview).toBeTypeOf('function')
    expect(backup.draft).toEqual(input.draft)
    worker.mockResolvedValueOnce([[61, 78, 200]])
    const next = await backup.retryReview!(signal, progress)
    expect(next.retryReview).toBeUndefined()
    expect(next.backing).toBe(band)
    expect(next.draft.phrasing).toEqual([[0, 200, 61, 78]])
    expect(input.draft.phrasing).toEqual([[0, 200, 60, 75]])
    expect(recognize).toHaveBeenCalledOnce()
  } finally {
    recognize.mockRestore()
  }
})

test('恢复人声音高后再次中断，只重试琴声复核，不替换正在校对的基础谱', async () => {
  const draft = { ...automatic, sheet: { ...automatic.sheet, vocalAnalysis: 'periodic' } }
  const recognize = vi.spyOn(music, 'readMusic').mockImplementationOnce(async (_, __, options) => {
    options!.store(band)
    return draft
  })
  try {
    const initial = await reviewImport(automatic, file, undefined, signal, progress)
    const input = await read(file, signal, 'song', progress)
    vi.mocked(rebuildVoice).mockResolvedValueOnce({ data: automatic, score: initial.preview })
    worker.mockRejectedValueOnce(new Error('复核中断'))
    const interrupted = await input.retryReview!(signal, progress)
    expect(interrupted.draft).toEqual(input.draft)
    expect(interrupted.retryReview).toBeTypeOf('function')
    progress.mockClear()
    worker.mockResolvedValueOnce([[61, 78, 200]])
    const result = await input.retryReview!(signal, progress)
    expect(rebuildVoice).toHaveBeenCalledOnce()
    expect(progress).not.toHaveBeenCalledWith('pitch')
    expect(result.draft.phrasing).toEqual([[0, 200, 61, 78]])
    expect(result.retryReview).toBeUndefined()
    expect(result.backing).toBe(band)
    expect(input.draft.phrasing).toEqual([[0, 200, 60, 75]])
    expect(recognize).toHaveBeenCalledOnce()
  } finally {
    recognize.mockRestore()
  }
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

test('首次未读到音高模型时提示基础谱，重试用已有伴奏恢复，跳过手改谱', async () => {
  const draft = { ...automatic, sheet: { ...automatic.sheet, vocalAnalysis: 'periodic' } }
  const initial = await reviewImport(draft, file, band, signal, progress)
  expect(initial).toMatchObject({ fallback: true, data: draft })
  expect(rebuildVoice).not.toHaveBeenCalled()
  const manual = { ...draft, sheet: { ...draft.sheet, title: '已校对' } }
  expect(await createReviewRetry(manual, file, band)(signal, progress)).not.toHaveProperty(
    'fallback',
  )
  expect(rebuildVoice).not.toHaveBeenCalled()
  vi.mocked(rebuildVoice).mockResolvedValueOnce({ data: automatic, score: initial.preview })
  worker.mockResolvedValueOnce([[61, 78, 200]])
  const reviewed = await createReviewRetry(draft, file, band)(signal, progress)
  expect(rebuildVoice).toHaveBeenCalledWith(
    expect.objectContaining({ legacyVoice: true }),
    file,
    band,
    signal,
    expect.any(Function),
  )
  expect(reviewed).not.toHaveProperty('fallback')
  expect(reviewed.preview.solo.demo?.[0]?.midi).toBe(61)
  expect(draft.sheet.vocalAnalysis).toBe('periodic')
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
