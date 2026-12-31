import { expect, it } from 'vitest'
import {
  pitchPreference,
  preference,
} from '../../../../../electron/renderer/transcription/engine/evidence/pitch/chroma'
import { observe } from '../../../../../electron/renderer/transcription/engine/evidence/channel'
import { pair } from '../fixture'

function source(keys: number[], repetitions: number) {
  const x = pair(680, [{ at: 90, end: 590, key: 59 }])
  const base = observe(x.vocal, 68).points[25]!
  const centers = Array.from({ length: repetitions }, () => keys).flat()
  const points = centers.flatMap((best) =>
    Array.from({ length: 18 }, () => ({ ...base, best, fundamental: best })),
  )
  return { profile: pitchPreference(points), base }
}

it.each([0, 3, 7])('整体移高 %i 个半音后，只有相邻两键难分时才听取稳定音级分布', (offset) => {
  const key = 52 + offset
  const { profile, base } = source([key, key + 2, key + 5, key + 7, key + 9], 12)
  const uncertain = { ...base, best: key + 1, fundamental: key + 0.51 }
  expect(preference(profile, uncertain, key)).toBeGreaterThan(0)
  expect(preference(profile, uncertain, key + 1)).toBe(0)
  expect(preference(profile, uncertain, key - 1)).toBe(0)
  expect(preference(profile, { ...uncertain, fundamental: key + 0.98 }, key)).toBe(0)
  expect(preference(profile, { ...uncertain, quiet: true }, key)).toBe(0)
})

it('短录音、单一长音和半音均匀的录音不假定调式', () => {
  for (const { profile, base } of [
    source([51, 54, 56, 58, 61], 2),
    source([54], 60),
    source(
      Array.from({ length: 12 }, (_, i) => i + 50),
      8,
    ),
  ]) {
    expect(preference(profile, { ...base, best: 55, fundamental: 54.52 }, 54)).toBe(0)
  }
})
