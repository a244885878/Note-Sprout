import { expect, it, vi } from 'vitest'
import { enhanceHere } from '../../../../electron/renderer/transcription/review'
import { analysisVersion } from '../../../../src/transcribe/pipeline/version'
import { duplicateOf, fileKey } from '../../../../src/importer/files/fileKey'
import { signal } from './measurement'

const observation = signal((t) => (t < 245 ? 60 : 62), [155, 245])
vi.mock('../../../../electron/renderer/transcription/analysis/measure', () => ({
  channels: async () => ({
    pcm: observation.pcm,
    side: new Int16Array(),
    samples: new DataView(new ArrayBuffer(0)),
  }),
  measureSong: async () => observation,
}))
vi.mock('../../../../src/importer/enhance/native', async (original) => ({
  ...(await original<typeof import('../../../../src/importer/enhance/native')>()),
  calibrate: async (_notes: unknown, curves: unknown[]) => curves,
}))

it('原音判重照常执行，主动另存时区分仅增加短音衔接的复核结果', async () => {
  const notes = [
    [155, 245, 60, 65],
    [245, 345, 62, 68],
  ]
  const source = 'a'.repeat(64)
  const expression = notes.map(([a, b]) => {
    const length = (b! - a!) / 10
    return {
      step: 0.01,
      cents: Array(length).fill(0),
      levels: Array(length).fill(1),
      brightness: Array(length).fill(55),
      backingDb: -12,
    }
  })
  const data = {
    title: '练习',
    author: '',
    format: 'JSON' as const,
    backing: true,
    sheet: {
      phrasing: notes,
      expression,
      vocalAnalysis: analysisVersion,
      nativeVersion: 1,
      performanceVersion: 6,
      nativeKey: source,
    },
  }
  const abort = new AbortController().signal
  const previous = await fileKey(new Blob([JSON.stringify([source, 'voice-1', notes])]), abort)
  const old = {
    fileKey: source,
    data: { ...data, sheet: { ...data.sheet, nativeKey: previous, melodyVersion: 1 } },
  }
  const review = async (d = data) => ({
    fileKey: source,
    data: (await enhanceHere(d, new Blob(), new Blob(), abort)).data,
  })
  const updated = await review()
  expect(updated.data.sheet).toMatchObject({ melodyVersion: 2 })
  expect(updated.data.sheet.phrasing).toEqual(notes)
  expect(updated.data.sheet.expression).not.toEqual(expression)
  expect(duplicateOf([old], updated)).toBe(old)
  expect(duplicateOf([old], updated, true)).toBeUndefined()
  expect(duplicateOf([old, updated], await review(), true)).toBe(updated)
  const measured = expression.map((c) => ({ ...c, pianoDipDb: 4 }))
  const same = await review({ ...data, sheet: { ...data.sheet, expression: measured } })
  expect(same.data.sheet.nativeKey).toBe(previous)
})
