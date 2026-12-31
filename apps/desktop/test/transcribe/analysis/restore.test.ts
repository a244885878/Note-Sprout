import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { pianoStrokes } from '../../../src/importer/performance/pianoLevels'
import * as recording from '../../../src/band/recording/recordingPcm'
import { originalFile } from '../../../src/collection/store/cache'
import { restoreEntries } from '../../../src/collection/store/context'
import { buildSong } from '../../../src/importer/files/definition'
import { runEnhancement } from '../../../src/importer/enhance/runEnhancement'
import { qingtian } from '../../../src/library/catalog/qingtian'
import * as grid from '../../../src/transcribe/arrangement/melodyGrid'
import { recover, recoverPcm } from '../../../src/transcribe/layers/residual'
import {
  needsVoiceReview,
  rebuildVoice,
  restoreScore,
} from '../../../src/transcribe/pipeline/restore'
import { analysisVersion } from '../../../src/transcribe/pipeline/version'
import { curves, recordingWave, sungGlide } from '../../band/recordingFixture'
import type { Phrasing } from '../../../src/library/score/phrasing'

vi.mock('../../../src/collection/store/cache', () => ({ originalFile: vi.fn() }))
vi.mock('../../../src/transcribe/layers/residual', () => ({
  recover: vi.fn(),
  recoverPcm: vi.fn(),
}))
vi.mock('../../../src/importer/performance/pianoLevels', () => ({
  pianoLevels: async () => [-2200],
  pianoStrokes: vi.fn(async () => [{ attack: -22 }]),
}))
vi.mock('../../../src/importer/enhance/runEnhancement', () => ({ runEnhancement: vi.fn() }))
const { detect } = vi.hoisted(() => ({ detect: vi.fn() }))
vi.mock('../../../src/transcribe/pipeline/vocal.worker?worker&inline', () => ({
  default: class {
    onmessage?: (event: { data: unknown }) => void
    postMessage(input: { detector: string; retry?: boolean }) {
      const elapsed = detect(input.detector) ?? 52000
      if (input.retry) {
        setTimeout(() => this.onmessage?.({ data: { received: 1200000, total: 15214386 } }), 19000)
        setTimeout(() => this.onmessage?.({ data: { ready: true } }), 36000)
        setTimeout(() => this.onmessage?.({ data: { sheet: automatic().sheet } }), elapsed)
        return
      }
      this.onmessage?.({ data: { sheet: automatic().sheet } })
    }
    terminate() {
      this.onmessage = undefined
    }
  },
}))

const backing = new Blob(['模拟伴奏'])
const original = new Blob(['模拟原音'])
const signal = new AbortController().signal

function automatic(changes: Record<string, unknown> = {}) {
  return {
    title: '音阶练习',
    author: '测试',
    format: 'JSON' as const,
    backing: true,
    sheet: {
      bpm: 120,
      sections: [{ name: '练习', bars: ['C 12345671', 'G 12345671'] }],
      vocalAnalysis: analysisVersion,
      phrasing: [[0, 200, 60, 75]],
      expression: [null],
      ...changes,
    },
  }
}

function saved(data = automatic()) {
  const record = { id: 'scale', revision: 1, data, raw: '[00:00.00]练习' }
  return restoreEntries([], [record]).rows[0]!
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('location', { href: 'https://localhost/' })
  vi.mocked(originalFile).mockResolvedValue(original)
  vi.mocked(recover).mockResolvedValue({ voice: new Float32Array(8), band: new Float32Array(8) })
  vi.mocked(recoverPcm).mockResolvedValue(new ArrayBuffer(44100))
  vi.mocked(runEnhancement).mockResolvedValue([[61, 70, 200]])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

test('载入曲库不读音频，首次选用当前自动谱只复核一次，不重新识别人声或改动原谱', async () => {
  const { song, raw, data } = saved()
  expect(song.legacyVoice).toBe(false)
  expect(needsVoiceReview(song)).toBe(true)
  expect(originalFile).not.toHaveBeenCalled()
  const result = await restoreScore(song, backing, signal)
  expect(result?.solo.phrasing).toEqual([[0, 200, 61, 70]])
  expect(result?.solo.demo?.[0]?.midi).toBe(61)
  expect(result?.solo.measures).toBe(song.solo.measures)
  expect(result?.vocal).toBe(song.vocal)
  expect(result?.harmony).toBe(song.harmony)
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(originalFile).toHaveBeenCalledExactlyOnceWith('scale')
  expect(recoverPcm).toHaveBeenCalledExactlyOnceWith(original, backing, signal)
  expect(recover).not.toHaveBeenCalled()
  expect(song.solo.phrasing).toEqual([[0, 200, 60, 75]])
  expect(data).toEqual(automatic())
  expect(raw).toBe('[00:00.00]练习')
})

test('有完整标识的旧复核谱只补演奏处理，不分轨、不覆盖原谱和歌词', async () => {
  const old = automatic({ nativeVersion: 1, nativeKey: 'a'.repeat(64) })
  const before = structuredClone(old)
  const { song, raw } = saved(old)
  vi.mocked(runEnhancement).mockResolvedValueOnce([[60, 75, 200, 0]])
  const result = await restoreScore(song, backing, signal)
  expect(runEnhancement).toHaveBeenCalledWith(expect.objectContaining({ mode: 'timing' }), signal)
  expect(recover).not.toHaveBeenCalled()
  expect(result?.solo.phrasing).toEqual(before.sheet.phrasing)
  expect(result?.vocal).toBe(song.vocal)
  expect(raw).toBe('[00:00.00]练习')
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(runEnhancement).toHaveBeenCalledTimes(1)
  expect(old).toEqual(before)
})

test('已有乐句的自动谱只核对声部，不重复改时值与力度，也不重写已保存的文件', async () => {
  const old = automatic({ nativeVersion: 1, nativeKey: 'b'.repeat(64), performanceVersion: 1 })
  const before = structuredClone(old)
  const { song } = saved(old)
  vi.mocked(runEnhancement).mockResolvedValueOnce([[60, 75, 200, 0]])
  const result = await restoreScore(song, backing, signal)
  expect(runEnhancement).toHaveBeenCalledWith(expect.objectContaining({ mode: 'layers' }), signal)
  expect(result?.solo.phrasing).toEqual(before.sheet.phrasing)
  expect(result?.vocal).toBe(song.vocal)
  expect(result?.fallback).toBeUndefined()
  expect(old).toEqual(before)
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(runEnhancement).toHaveBeenCalledTimes(1)
  expect(recover).not.toHaveBeenCalled()
})

function stacked(changes: Record<string, unknown> = {}) {
  const phrasing = [54, 57, 53, 65, 53, 57, 55].map((key, i) => [i * 200, i * 200 + 200, key, 72])
  const curve = {
    step: 0.01,
    cents: Array(20).fill(0),
    levels: Array(20).fill(1),
    brightness: Array(20).fill(45),
    backingDb: -23,
    pianoBalanceDb: -0.84,
  }
  return automatic({
    nativeVersion: 1,
    nativeKey: 'd'.repeat(64),
    performanceVersion: 2,
    phrasing,
    expression: phrasing.map(() => curve),
    ...changes,
  })
}

test('第二版录音谱只在首次选用时核对孤立高音，其余按键、时值和实测力度保持不变', async () => {
  const old = stacked()
  const before = structuredClone(old)
  const { song } = saved(old)
  expect(needsVoiceReview(song)).toBe(true)
  expect(originalFile).not.toHaveBeenCalled()
  const rows = old.sheet.phrasing.map(([s, e, k, v], i) => [
    i === 3 ? 53 : i === 1 ? k! + 12 : k,
    v,
    e,
    s,
  ])
  vi.mocked(recoverPcm).mockResolvedValueOnce(new ArrayBuffer(2 * 44100))
  vi.mocked(runEnhancement).mockResolvedValueOnce(rows)
  const result = await restoreScore(song, backing, signal)
  expect(runEnhancement).toHaveBeenCalledWith(
    expect.objectContaining({ mode: 'layers', notes: before.sheet.phrasing }),
    signal,
  )
  expect(result?.fallback).toBeUndefined()
  expect(result?.solo.phrasing).toEqual(
    before.sheet.phrasing.map((n, i) => (i === 3 ? [600, 800, 53, 72] : n)),
  )
  expect(result?.solo.demo?.[3]?.expression?.pianoBalanceDb).toBe(-0.84)
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(originalFile).toHaveBeenCalledTimes(1)
  expect(old).toEqual(before)
  expect(song.solo.phrasing).toEqual(before.sheet.phrasing)
  expect(recover).not.toHaveBeenCalled()
})

function repeatedScore(version: number, old: number) {
  const phrasing = [
    [0, 200, 60, 75],
    [209, 409, 60, 72],
  ]
  const expression = phrasing.map(() => ({
    step: 0.01,
    cents: Array(20).fill(0),
    levels: Array(20).fill(1),
    brightness: Array(20).fill(45),
    backingDb: -23,
    pianoDipDb: 1,
    pianoBalanceDb: old,
    pianoDampDb: old,
    pianoAccentDb: 0.6,
  }))
  return stacked({ performanceVersion: version, phrasing, expression })
}

test('第二至五版自动同键谱按最终按键校准，更新只在内存生效，旧补偿不叠加', async () => {
  const samples = new DataView(new ArrayBuffer(22050 * 4))
  vi.spyOn(recording, 'readBacking').mockResolvedValue(samples)
  const strokes = vi.mocked(pianoStrokes)
  strokes.mockResolvedValue([{ attack: -27, dip: 1 }, { attack: -23 }])
  let reference
  for (const version of [2, 3, 4, 5]) {
    const data = repeatedScore(version, version - 3)
    const before = structuredClone(data)
    const { song } = saved(data)
    expect(needsVoiceReview(song)).toBe(true)
    const first = await restoreScore(song, backing, signal)
    expect(first?.fallback).toBeUndefined()
    expect(await restoreScore(song, backing, signal)).toBe(first)
    expect(strokes).toHaveBeenCalledTimes(2)
    expect(strokes.mock.calls[0]![0]).toEqual(data.sheet.phrasing)
    expect(strokes.mock.calls[0]![3]).toBe(samples)
    for (const point of strokes.mock.calls[0]![1] as Record<string, unknown>[]) {
      expect(point.pianoAccentDb).toBe(0.6)
      expect(point.pianoBalanceDb).toBeUndefined()
      expect(point.pianoDampDb).toBeUndefined()
    }
    const demo = first!.solo.demo!
    if (reference) expect(demo).toEqual(reference)
    reference = demo
    expect(data).toEqual(before)
    expect(first?.harmony).toBe(song.harmony)
    expect(first?.vocal).toBe(song.vocal)
    strokes.mockClear()
  }
  expect(runEnhancement).not.toHaveBeenCalled()
  expect(needsVoiceReview(saved(repeatedScore(6, 0.2)).song)).toBe(false)
})

test('旧谱听不到实录时仍能选用，复听中断不缓存半成品，重试成功后才复用', async () => {
  const data = repeatedScore(4, -0.7)
  const before = structuredClone(data)
  const load = vi
    .spyOn(recording, 'readBacking')
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(new DataView(new ArrayBuffer(22050 * 4)))
  const strokes = vi.mocked(pianoStrokes)
  const legacy = await restoreScore(saved(data).song, backing, signal)
  expect(legacy?.solo.demo?.[0]?.expression?.pianoBalanceDb).toBe(-0.7)
  expect(strokes).not.toHaveBeenCalled()
  const { song } = saved(data)
  const abort = new AbortController()
  const played = [{ attack: -24 }, { attack: -23 }]
  strokes
    .mockRejectedValueOnce(new Error('采样不可用'))
    .mockResolvedValueOnce(played)
    .mockImplementationOnce(async () => {
      abort.abort()
      return played
    })
    .mockResolvedValue(played)
  const failed = await restoreScore(song, backing, signal)
  expect(failed?.fallback).toBe(true)
  expect(failed?.solo).toBe(song.solo)
  expect(await restoreScore(song, backing, abort.signal)).toBeUndefined()
  const retried = await restoreScore(song, backing, signal)
  expect(retried?.fallback).toBeUndefined()
  expect(await restoreScore(song, backing, signal)).toBe(retried)
  expect(load).toHaveBeenCalledTimes(4)
  expect(strokes).toHaveBeenCalledTimes(5)
  expect(data).toEqual(before)
})

test('同键之间有休止、实测曲线缺失或手工编辑的旧谱不会触发整曲校准', () => {
  const old = repeatedScore(4, 1)
  for (const change of [
    { title: '手动校对' },
    { expression: [old.sheet.expression[0], null] },
    {
      expression: curves([
        [0, 200, 60, 75],
        [209, 409, 60, 72],
      ]).map((c) => ({ ...c, pianoBalanceDb: undefined })),
    },
    {
      phrasing: [
        [0, 200, 60, 75],
        [225, 425, 60, 72],
      ],
    },
    { nativeKey: undefined },
  ]) {
    expect(needsVoiceReview(saved(automatic({ ...old.sheet, ...change })).song)).toBe(false)
  }
})

function overlap() {
  const phrasing = [
    [110, 310, 60, 71],
    [310, 450, 61, 65],
    [450, 820, 60, 71],
  ]
  const expression = phrasing.map(([a, b]) => {
    const n = Math.ceil((b! - a!) / 10)
    return {
      step: 0.01,
      cents: Array(n).fill(0),
      levels: Array(n).fill(1),
      brightness: Array(n).fill(40),
      backingDb: -21,
      pianoBalanceDb: 0.4,
      pianoDampDb: 5,
    }
  })
  const samples = new Int16Array(22050)
  for (let i = 0; i < samples.length; i++) {
    const time = (2 * Math.PI * i) / 22050
    samples[i] = Math.round(
      6000 * Math.sin(261.6256 * time) +
        3200 * Math.sin(523.2511 * time) +
        3000 * Math.sin(329.6276 * time),
    )
  }
  vi.mocked(recoverPcm).mockResolvedValue(samples.buffer)
  return { phrasing, expression }
}

test('合并误认的短邻音后才形成同键时，按保留的两次落键重测制音', async () => {
  const { phrasing, expression } = overlap()
  const wav = new Blob([recordingWave()], { type: 'audio/wav' })
  const strokes = vi.mocked(pianoStrokes)
  strokes.mockResolvedValue([{ attack: -24, dip: 1 }, { attack: -23 }])
  for (const performanceVersion of [2, 3, 4]) {
    const data = stacked({ phrasing, expression, performanceVersion })
    const { song } = saved(data)
    const result = await restoreScore(song, wav, signal)
    const track = [[110, 450, 60, 71], phrasing[2]]
    expect(result?.solo.phrasing).toEqual(track)
    expect(strokes).toHaveBeenCalledTimes(2)
    expect(strokes.mock.calls[0]![0]).toEqual(track)
    expect(strokes.mock.calls[0]![3]).toBeInstanceOf(DataView)
    expect(strokes.mock.calls[0]![1]).not.toContainEqual(
      expect.objectContaining({ pianoDampDb: 5 }),
    )
    expect(expression[1]!.pianoDampDb).toBe(5)
    strokes.mockClear()
  }
})

test('滑入后重新分字时，即使新字已清除旧补偿，仍按最终的同键连击校准', async () => {
  const { audio } = sungGlide()
  vi.mocked(recoverPcm).mockResolvedValue(audio)
  const wav = new Blob([recordingWave()], { type: 'audio/wav' })
  const strokes = vi.mocked(pianoStrokes)
  strokes.mockResolvedValue([{ attack: -24, dip: 1 }, { attack: -23 }])
  const head = [40, 170, 60, 72] as const
  const cases: Phrasing[] = [
    [[...head], [170, 940, 61, 67]],
    [[...head], [170, 565, 61, 67], [570, 940, 61, 64]],
  ]
  for (const performanceVersion of [2, 3]) {
    for (const phrasing of cases) {
      const expression = curves(phrasing)
      const { song } = saved(stacked({ phrasing, expression, performanceVersion, bpm: 200 }))
      const result = await restoreScore(song, wav, signal)
      const track = result?.solo.phrasing
      expect(track?.map((row) => row[2])).toEqual([61, 61])
      expect(strokes).toHaveBeenCalledTimes(2)
      expect(strokes.mock.calls[0]![0]).toEqual(track)
      expect(expression[0]!.pianoBalanceDb).toBe(1)
      strokes.mockClear()
    }
  }
})

test('第五版即使有邻音和连击也只重测钢琴，保留全部按键与原声曲线', async () => {
  const { phrasing, expression } = overlap()
  phrasing.push([820, 960, 60, 68])
  expression.push(structuredClone(expression[1]!))
  const data = stacked({ phrasing, expression, performanceVersion: 5 })
  const before = structuredClone(data)
  const { song } = saved(data)
  const strokes = vi.mocked(pianoStrokes)
  strokes.mockResolvedValue(phrasing.map(() => ({ attack: -22, dip: 2 })))
  const result = await restoreScore(
    song,
    new Blob([recordingWave()], { type: 'audio/wav' }),
    signal,
  )
  expect(result?.solo.phrasing).toEqual(phrasing)
  expect(strokes).toHaveBeenCalledTimes(2)
  for (const [track] of strokes.mock.calls) expect(track).toEqual(phrasing)
  expect(result?.solo.demo?.map((key) => key.expression?.levels)).toEqual(
    expression.map((e) => e.levels),
  )
  expect(runEnhancement).not.toHaveBeenCalled()
  expect(data).toEqual(before)
})

test('第四版复核重叠的短邻音，保留下一字、原库与手校结果，第五版无连击时不再分析', async () => {
  const { phrasing, expression } = overlap()
  const older = stacked({ phrasing, expression, performanceVersion: 4 })
  const original = structuredClone(older)
  const { song } = saved(older)
  expect(needsVoiceReview(song)).toBe(true)
  const result = await restoreScore(song, backing, signal)
  expect(result?.solo.phrasing).toEqual([[110, 450, 60, 71], phrasing[2]])
  expect(result?.solo.demo?.[0]?.expression?.pianoBalanceDb).toBe(0.4)
  expect(result?.harmony).toBe(song.harmony)
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(older).toEqual(original)
  for (const changes of [{ performanceVersion: 5 }, { title: '手校' }, { nativeKey: undefined }]) {
    const protectedScore = saved(
      stacked({ phrasing, expression, performanceVersion: 4, ...changes }),
    ).song
    expect(needsVoiceReview(protectedScore)).toBe(false)
    expect(await restoreScore(protectedScore, backing, signal)).toBeUndefined()
  }
  expect(originalFile).toHaveBeenCalledTimes(1)
  expect(recoverPcm).toHaveBeenCalledTimes(1)
  expect(runEnhancement).not.toHaveBeenCalled()
  expect(recover).not.toHaveBeenCalled()
})

test('第二、三版自动谱借原始发声校对半音，不重复运行分轨和声部分析，手校与新版不再读录音', async () => {
  const phrasing = [
    [100, 245, 60, 72],
    [250, 518, 61, 67],
  ]
  const expression = phrasing.map(([a, b]) => {
    const n = Math.ceil((b! - a!) / 10)
    return {
      step: 0.01,
      cents: Array(n).fill(0),
      levels: Array(n).fill(1),
      brightness: Array(n).fill(50),
      backingDb: -26,
      pianoDipDb: 0,
    }
  })
  const pcm = new ArrayBuffer(44100)
  const samples = new DataView(pcm)
  let phase = 0
  for (let i = 0; i < 22050; i++) {
    const key = 60 + Math.max(0, Math.min(1, (i / 22.05 - 186) / 130))
    phase += ((2 * Math.PI * 440) / 22050) * 2 ** ((key - 69) / 12)
    samples.setInt16(2 * i, Math.round(9000 * Math.sin(phase)), true)
  }
  vi.mocked(recoverPcm).mockResolvedValue(pcm)
  for (const performanceVersion of [2, 3]) {
    const data = stacked({ performanceVersion, phrasing, expression })
    const before = structuredClone(data)
    const { song } = saved(data)
    expect(needsVoiceReview(song)).toBe(true)
    const reviewed = await restoreScore(song, backing, signal)
    expect(reviewed?.solo.phrasing).toEqual([[100, 518, 61, 70]])
    expect(reviewed?.solo.demo).toHaveLength(1)
    expect(reviewed?.harmony).toBe(song.harmony)
    expect(reviewed?.vocal).toBe(song.vocal)
    expect(await restoreScore(song, backing, signal)).toBe(reviewed)
    expect(data).toEqual(before)
    expect(song.solo.phrasing).toEqual(before.sheet.phrasing)
  }
  for (const change of [
    { title: '手校' },
    { performanceVersion: 4 },
    { expression: [null, expression[1]] },
    { nativeKey: undefined },
  ]) {
    const { song } = saved(stacked({ phrasing, expression, performanceVersion: 3, ...change }))
    expect(needsVoiceReview(song)).toBe(false)
    expect(await restoreScore(song, backing, signal)).toBeUndefined()
  }
  expect(recoverPcm).toHaveBeenCalledTimes(2)
  expect(originalFile).toHaveBeenCalledTimes(2)
  expect(runEnhancement).not.toHaveBeenCalled()
  expect(recover).not.toHaveBeenCalled()
})

test('孤立高音缺少来源、手改表情、跨休止或已更新时不复核，缺少录音时继续保留原谱', async () => {
  const untouched = stacked().sheet.phrasing
  for (const data of [
    stacked({ nativeKey: undefined }),
    stacked({ title: '手工校正' }),
    stacked({ performanceVersion: 3 }),
    stacked({ expression: untouched.map(() => null) }),
    stacked({ phrasing: untouched.map((row, i) => (i === 2 ? [400, 517, 53, 72] : row)) }),
  ]) {
    expect(needsVoiceReview(saved(data).song)).toBe(false)
  }
  vi.mocked(originalFile).mockResolvedValueOnce(undefined)
  const { song } = saved(stacked())
  expect(await restoreScore(song, backing, signal)).toBeUndefined()
  expect(runEnhancement).not.toHaveBeenCalled()
  expect(song.solo.phrasing).toEqual(untouched)
})

test('新导入回退谱、手工谱、已处理或缺少来源的旧谱、器乐和指弹不再复核', async () => {
  for (const song of [
    buildSong(automatic(), 'fresh'),
    saved(automatic({ title: '手工校对' })).song,
    saved(automatic({ nativeVersion: 1 })).song,
    saved(automatic({ nativeVersion: 1, nativeKey: 'c'.repeat(64), performanceVersion: 2 })).song,
    saved(automatic({ nativeVersion: 1, nativeKey: 'c'.repeat(64), performanceVersion: 3 })).song,
    saved(
      automatic({
        title: '改过',
        nativeVersion: 1,
        nativeKey: 'c'.repeat(64),
        performanceVersion: 1,
      }),
    ).song,
    saved(automatic({ performanceVersion: 1 })).song,
    saved(automatic({ title: '已校正', nativeVersion: 1, nativeKey: 'c'.repeat(64) })).song,
    saved(automatic({ instrumental: true })).song,
    qingtian,
  ]) {
    expect(needsVoiceReview(song)).toBe(false)
    expect(await restoreScore(song, backing, signal)).toBeUndefined()
  }
  expect(originalFile).not.toHaveBeenCalled()
})

test.each(['', 'index.html', 'downloads/NoteSprout-Converter.html?mode=online'])(
  '从 %s 重试音高分析时复用同站点的模型路径',
  async (page) => {
    vi.stubGlobal('location', new URL('https://localhost/Note-Sprout/' + page))
    const { song } = saved(automatic({ vocalAnalysis: 'periodic' }))
    expect(await rebuildVoice(song, original, backing, signal)).toBeDefined()
    expect(detect).toHaveBeenCalledWith('https://localhost/Note-Sprout/pitch/detect.mjs')
  },
)

test('主动重试音高时按实际流量续期，取消后不接收完成消息', async () => {
  vi.useFakeTimers()
  const { song } = saved(automatic({ vocalAnalysis: 'periodic' }))
  const progress = vi.fn()
  const result = rebuildVoice(song, original, backing, signal, progress)
  await vi.advanceTimersByTimeAsync(52000)
  expect(progress).toHaveBeenCalledWith({ received: 1200000, total: 15214386 })
  expect(progress).toHaveBeenLastCalledWith(undefined)
  expect(await result).toBeDefined()
  expect(vi.getTimerCount()).toBe(0)

  const request = new AbortController()
  const stopped = rebuildVoice(song, original, backing, request.signal, progress)
  await vi.advanceTimersByTimeAsync(15000)
  request.abort()
  await vi.advanceTimersByTimeAsync(40000)
  expect(await stopped).toBeUndefined()
  expect(progress).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

test.each([
  ['desktop', 78000, true],
  ['desktop', 217000, false],
  ['production', 78000, false],
] as const)('主动重试 %s 到 %i ms 时按模型就绪后的分析时限处理', async (mode, elapsed, ok) => {
  vi.stubEnv('MODE', mode)
  vi.useFakeTimers()
  const { song } = saved(automatic({ vocalAnalysis: 'periodic' }))
  detect.mockReturnValueOnce(elapsed)
  const result = rebuildVoice(song, original, backing, signal, vi.fn())
  await vi.advanceTimersByTimeAsync(elapsed)
  expect(!!(await result)).toBe(ok)
  expect(vi.getTimerCount()).toBe(0)
})

test('旧谱复核失败时先用还原谱，下次只重试复核，成功后复用结果', async () => {
  const { song } = saved(automatic({ vocalAnalysis: 'old', phrasing: [[0, 200, 48, 75]] }))
  vi.mocked(runEnhancement).mockRejectedValueOnce(new Error('离线'))
  expect(song.legacyVoice).toBe(true)
  const fallback = await restoreScore(song, backing, signal)
  expect(fallback?.fallback).toBe(true)
  expect(fallback?.solo.demo?.[0]?.midi).toBe(60)
  const result = await restoreScore(song, backing, signal)
  expect(result?.fallback).toBeUndefined()
  expect(result?.solo.demo?.[0]?.midi).toBe(61)
  expect(result?.vocal).toBe(fallback?.vocal)
  expect(result?.harmony).toBe(fallback?.harmony)
  expect(song.solo.demo?.[0]?.midi).toBe(48)
  expect(await restoreScore(song, backing, signal)).toBe(result)
  expect(recover).toHaveBeenCalledExactlyOnceWith(original, backing, signal)
  expect(runEnhancement).toHaveBeenCalledTimes(2)
})

test('已有对象小节的自动谱同步更新主旋律谱面，弹唱、和弦和歌词保持原样', async () => {
  const bar = {
    symbol: 'C',
    pitches: [60, null, null, null, null, null, null, null],
    strengths: [75],
  }
  const { song, raw } = saved(automatic({ sections: [{ name: '练习', bars: [bar, bar] }] }))
  const result = await restoreScore(song, backing, signal)
  expect(result?.solo.notes[0]?.key.midi).toBe(61)
  expect(result?.solo.notes[0]?.velocity).toBe(70)
  expect(result?.solo.demo?.[0]?.midi).toBe(61)
  expect(result?.solo.totalSlots).toBe(song.solo.totalSlots)
  expect(result?.vocal).toBe(song.vocal)
  expect(result?.harmony).toBe(song.harmony)
  expect(song.solo.notes[0]?.key.midi).toBe(60)
  expect(raw).toBe('[00:00.00]练习')
})

test('复核结果小节数不符时保留当前主线，重新选曲后可重试', async () => {
  const { song } = saved()
  vi.spyOn(grid, 'reviewedSections').mockReturnValueOnce([{ name: '短谱', bars: ['C 12345671'] }])
  expect((await restoreScore(song, backing, signal))?.solo).toBe(song.solo)
  expect((await restoreScore(song, backing, signal))?.solo.demo?.[0]?.midi).toBe(61)
  expect(runEnhancement).toHaveBeenCalledTimes(2)
})

test('切歌取消后丢弃结果，回到原曲可再复核，其他条目的回退谱不串用', async () => {
  const { song } = saved()
  const request = new AbortController()
  vi.mocked(runEnhancement).mockImplementationOnce(async () => {
    request.abort()
    return [[59, 66, 200]]
  })
  expect(await restoreScore(song, backing, request.signal)).toBeUndefined()
  const other = saved().song
  vi.mocked(runEnhancement).mockRejectedValueOnce(new Error('当前环境不支持'))
  expect((await restoreScore(other, backing, signal))?.solo).toBe(other.solo)
  expect((await restoreScore(song, backing, signal))?.solo.demo?.[0]?.midi).toBe(61)
  expect((await restoreScore(other, backing, signal))?.solo.demo?.[0]?.midi).toBe(61)
  expect(runEnhancement).toHaveBeenCalledTimes(4)
})

test('无原音时不发起复核，已有原音时无需改动的谱可直接复用', async () => {
  const { song } = saved()
  vi.mocked(originalFile).mockResolvedValueOnce(undefined)
  expect(await restoreScore(song, backing, signal)).toBeUndefined()
  expect(runEnhancement).not.toHaveBeenCalled()
  vi.mocked(runEnhancement).mockResolvedValueOnce([[60, 75, 200]])
  expect((await restoreScore(song, backing, signal))?.solo).toBe(song.solo)
})
