import { expect, it } from 'vitest'
import { prepare } from '../../../../electron/renderer/transcription/trial/score'
import { transcribe } from '../../../../electron/renderer/transcription/engine/transcribe'
import { measuredCurve } from '../../../../src/importer/vocal/vocalTurns'
import { readExpression } from '../../../../src/library/score/expression'
import { pair } from '../engine/fixture'

const pulses = [
  { at: 100, end: 280, key: 58 },
  { at: 280, end: 490, key: 60 },
  { at: 490, end: 890, key: 58 },
]
const backing = () => new DataView(new ArrayBuffer(88244), 44)

it('先从完整证据定谱，再按原样时值重测表情。保持原生校准的伴奏字节偏移', () => {
  const recording = pair(1000, pulses)
  const samples = backing()
  const source = transcribe(recording)
  const result = prepare({ recording, samples })
  expect(result.pcm).toBe(recording.vocal.frames.pcm)
  expect(result.samples).toBe(samples)
  expect(result.samples.byteOffset).toBe(44)
  expect(result.notes).toEqual(source.notes)
  expect(result.notes.map((n) => n[2])).toEqual([58, 60, 58])
  expect(result.curves).toHaveLength(source.notes.length)
  for (const [i, [a, b]] of source.notes.entries())
    expect(measuredCurve(readExpression(result.curves[i], b - a))).toBe(true)
})

it('伴奏长度不匹配、无声、单路缺少有效声学证据都不能生成已复核谱', () => {
  expect(() =>
    prepare({ recording: pair(1000, pulses), samples: new DataView(new ArrayBuffer(1000)) }),
  ).toThrow()
  expect(() => prepare({ recording: pair(1000), samples: backing() })).toThrow()
  expect(() => prepare({ recording: pair(1000, pulses, []), samples: backing() })).toThrow()
})
