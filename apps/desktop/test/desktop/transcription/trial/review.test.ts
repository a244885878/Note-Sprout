import { beforeEach, expect, it, vi } from 'vitest'
import { canEnhance, enhanceHere } from '../../../../electron/renderer/transcription/trial/review'
import { pairedChannels } from '../../../../electron/renderer/transcription/analysis/measure'
import { measurePair } from '../../../../electron/renderer/transcription/trial/pair'
import { run } from '../../../../electron/renderer/transcription/trial/run'
import { prepare } from '../../../../electron/renderer/transcription/trial/score'
import { studio } from '../../../../electron/renderer/playback/audio'
import { analysisVersion } from '../../../../src/transcribe/pipeline/version'
import { calibrate, enhanceHere as oldReview } from '../../../../src/importer/enhance/native'
import { duplicateOf, enhancedKey, importKey } from '../../../../src/importer/files/fileKey'
import type { Definition } from '../../../../src/importer/files/definition'
import { pair } from '../engine/fixture'

vi.mock('../../../../electron/renderer/playback/audio', () => ({ studio: vi.fn(() => ({})) }))
vi.mock('../../../../electron/renderer/transcription/analysis/measure', () => ({
  pairedChannels: vi.fn(),
}))
vi.mock('../../../../electron/renderer/transcription/trial/pair', () => ({ measurePair: vi.fn() }))
vi.mock('../../../../electron/renderer/transcription/trial/run', () => ({ run: vi.fn() }))
vi.mock('../../../../src/importer/enhance/native', async (original) => ({
  ...(await original<typeof import('../../../../src/importer/enhance/native')>()),
  enhanceHere: vi.fn(),
  calibrate: vi.fn(),
}))

const data = (more: Record<string, unknown> = {}): Extract<Definition, { format: 'JSON' }> => ({
  title: '输入',
  author: '',
  format: 'JSON',
  backing: true,
  sheet: {
    bpm: 120,
    phrasing: [[0, 850, 31, 64]],
    expression: [{}],
    vocalAnalysis: analysisVersion,
    sections: [{ bars: [{ pitches: [31], strengths: [64], chord: 'Am' }] }],
    ...more,
  },
})
const recording = pair(1000, [
  { at: 80, end: 360, key: 63 },
  { at: 360, end: 710, key: 65 },
])
const { mix, vocal } = recording
const samples = new DataView(new ArrayBuffer(88200))
const original = new Blob(['source'])
const backing = new Blob(['band'])
const signal = new AbortController().signal

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pairedChannels).mockResolvedValue({
    pcm: vocal.frames.pcm as Int16Array<ArrayBuffer>,
    mix: mix.frames.pcm as Int16Array<ArrayBuffer>,
    samples,
  })
  vi.mocked(measurePair).mockResolvedValue(recording)
  vi.mocked(run).mockImplementation(async (input) => prepare(input))
  vi.mocked(calibrate).mockImplementation(async (_notes, curves) => curves)
})

it('只接收全新自动分轨任务，成品、手改和历史复核不进入试验入口', async () => {
  expect(canEnhance(data())).toBe(true)
  for (const item of [
    { ...data(), backing: false },
    data({ title: '手改' }),
    data({ instrumental: true }),
    data({ melodyVersion: 4 }),
    data({ nativeVersion: 1 }),
    data({ performanceVersion: 5 }),
    data({ nativeKey: 'a'.repeat(64) }),
    data({ vocalAnalysis: 'periodic' }),
    data({ expression: [] }),
    data({ phrasing: [] }),
  ]) {
    expect(canEnhance(item)).toBe(false)
    await expect(enhanceHere(item, original, backing, signal)).rejects.toThrow()
  }
  vi.mocked(studio).mockReturnValueOnce(undefined)
  await expect(enhanceHere(data(), original, backing, signal)).rejects.toThrow()
  expect(pairedChannels).not.toHaveBeenCalled()
})

it('旧草稿只保留作回退。换掉草稿中的音高、表情和标题，定谱、力度和摘要不变', async () => {
  const first = data()
  const snapshot = structuredClone(first)
  const { data: updated } = await enhanceHere(first, original, backing, signal)
  const other = data({
    phrasing: [
      [200, 480, 51, 60],
      [580, 690, 64, 42],
    ],
    expression: [{}, {}],
  })
  const { data: second } = await enhanceHere({ ...other, title: '改名' }, original, backing, signal)
  expect(first).toEqual(snapshot)
  expect(oldReview).not.toHaveBeenCalled()
  expect(measurePair).toHaveBeenCalledWith(mix.frames.pcm, vocal.frames.pcm, signal)
  expect(updated.sheet).toMatchObject({ nativeVersion: 1, performanceVersion: 6, melodyVersion: 5 })
  expect(updated.sheet.phrasing.map((n) => n[2])).toEqual([63, 65])
  expect(updated.sheet.expression).toHaveLength(2)
  expect(second.sheet).toEqual(updated.sheet)
  expect(updated.sheet.sections).toMatchObject([{ bars: [{ chord: 'Am' }] }])
  expect(updated.sheet.sections).not.toEqual(first.sheet.sections)
  expect(calibrate).toHaveBeenCalledWith(
    updated.sheet.phrasing,
    updated.sheet.expression,
    vocal.frames.pcm.buffer,
    samples,
    signal,
  )
  const fileKey = await importKey(original, signal)
  const old = { fileKey, data: first }
  expect(duplicateOf([old], { fileKey, data: updated })).toBe(old)
  expect(duplicateOf([old], { fileKey, data: updated }, true)).toBeUndefined()
  expect(enhancedKey(updated)).toMatch(/^[0-9a-f]{64}$/)
  expect(duplicateOf([{ data: updated }], { data: second }, true)).toBeDefined()
  const changed = await enhanceHere(other, new Blob(['different']), backing, signal)
  expect(enhancedKey(changed.data)).not.toBe(enhancedKey(second))
})

it('缺测、校准失败和损坏曲线都保留原稿可重试', async () => {
  const draft = data()
  const snapshot = structuredClone(draft)
  const start = () => enhanceHere(draft, original, backing, signal)
  vi.mocked(measurePair).mockRejectedValueOnce(new Error('缺少资源'))
  await expect(start()).rejects.toThrow('缺少资源')
  vi.mocked(calibrate).mockRejectedValueOnce(new Error('校准失败'))
  await expect(start()).rejects.toThrow('校准失败')
  vi.mocked(calibrate).mockResolvedValueOnce([{}, {}])
  await expect(start()).rejects.toThrow()
  vi.mocked(calibrate).mockResolvedValueOnce([])
  await expect(start()).rejects.toThrow()
  expect(draft).toEqual(snapshot)
  expect((await start()).data.sheet.melodyVersion).toBe(5)
})

it.each(['decode', 'measure', 'decision', 'calibrate'])(
  '取消优先于写回，停止后续处理 %s',
  async (stage) => {
    const c = new AbortController()
    if (stage === 'decode')
      vi.mocked(pairedChannels).mockImplementationOnce(async () => {
        c.abort()
        return {
          pcm: vocal.frames.pcm as Int16Array<ArrayBuffer>,
          mix: mix.frames.pcm as Int16Array<ArrayBuffer>,
          samples,
        }
      })
    if (stage === 'measure')
      vi.mocked(measurePair).mockImplementationOnce(async () => {
        c.abort()
        return recording
      })
    if (stage === 'decision')
      vi.mocked(run).mockImplementationOnce(async (input) => {
        c.abort()
        return prepare(input)
      })
    if (stage === 'calibrate')
      vi.mocked(calibrate).mockImplementationOnce(async (_notes, curves) => {
        c.abort()
        return curves
      })
    await expect(enhanceHere(data(), original, backing, c.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    if (stage === 'decode') expect(measurePair).not.toHaveBeenCalled()
    if (stage === 'decode' || stage === 'measure') expect(run).not.toHaveBeenCalled()
    if (stage !== 'calibrate') expect(calibrate).not.toHaveBeenCalled()
  },
)
