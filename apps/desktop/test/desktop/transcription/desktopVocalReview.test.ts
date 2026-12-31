import { expect, it } from 'vitest'
import { canReviewPerformance, enhanceHere } from '../../../electron/renderer/transcription/review'
import { analysisVersion } from '../../../src/transcribe/pipeline/version'

const song = {
  title: '诊断',
  author: '',
  format: 'JSON' as const,
  backing: true,
  sheet: {
    phrasing: [[0, 200, 69, 70]],
    vocalAnalysis: analysisVersion,
    expression: [
      {
        step: 0.01,
        cents: Array(20).fill(0),
        levels: Array(20).fill(1),
        brightness: Array(20).fill(50),
        backingDb: -18,
      },
    ],
    nativeKey: 'a'.repeat(64),
    nativeVersion: 1,
    performanceVersion: 6,
  },
}
it('只让有原录音的自动谱走新复核，保护配对、已编辑、器乐与已完成的版本', async () => {
  expect(canReviewPerformance(song)).toBe(true)
  expect(canReviewPerformance({ ...song, backing: false })).toBe(false)
  for (const fields of [
    { title: '配对曲谱' },
    { instrumental: true },
    { nativeKey: undefined },
    { nativeKey: 'fake' },
    { melodyVersion: 1 },
    { melodyVersion: 2 },
    { melodyVersion: 3 },
    { melodyVersion: 4 },
    { performanceVersion: 8 },
    { vocalAnalysis: 'invalid' },
    { expression: [] },
    { expression: [null] },
  ]) {
    const data = { ...song, sheet: { ...song.sheet, ...fields } }
    expect(canReviewPerformance(data)).toBe(false)
    await expect(
      enhanceHere(data, new Blob(), new Blob(), new AbortController().signal),
    ).rejects.toThrow('自动')
  }
  const signal = AbortSignal.abort()
  await expect(enhanceHere(song, new Blob(), new Blob(), signal)).rejects.toBe(signal.reason)
})
