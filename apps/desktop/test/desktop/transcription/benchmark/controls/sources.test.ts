import { describe, it, expect } from 'vitest'
import { lane, pair } from '../../engine/fixture.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import {
  checkRecording,
  keys,
  lowestKey,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
import { isolate, localChoice, decision, paths } from './sources.ts'
import { similarity } from './unrelated.ts'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend.ts'

const a = [
  { at: 20, end: 290, key: 61 },
  { at: 320, end: 620, key: 66 },
]
const b = [{ at: 50, end: 540, key: 74 }]
describe('独立拆分联合定谱的决策', () => {
  it.each(['mix', 'vocal'] as const)('只保留 %s，干扰、清空另一条输入不改变结果', (source) => {
    const full = pair(680, a, b)
    const alt = pair(680, a, b)
    alt[source === 'mix' ? 'vocal' : 'mix'].frames = lane(680)
    const test = isolate(full, source)
    expect(checkRecording(test)).toBe(680)
    expect(test.vocal.frames).toBe(full[source].frames)
    expect(test.mix.frames).toEqual(lane(680))
    const r = transcribe(test)
    expect(r.notes.length).toBeGreaterThan(0)
    expect(r).toEqual(transcribe(isolate(alt, source)))
    expect(r.verified).toBe(false)
    expect(full.mix.frames.pcm.some((x) => x !== 0)).toBe(true)
    expect(full.vocal.frames.pcm.some((x) => x !== 0)).toBe(true)
    expect(r.notes.map((x) => x[2])).toEqual((source === 'mix' ? b : a).map((x) => x.key))
  })
  it('保持与产品的定谱起止和键位相同，关掉相似度时不从第一个样本借证据', () => {
    const recording = pair(680, a)
    const e = gather(recording, 680)
    expect(decision(e, 680)).toEqual(transcribe(recording).notes.map((n) => n.slice(0, 3)))
    const m = similarity(e)
    expect(m.target.length).toBe(68)
    expect(m.target.every((x) => x === -1)).toBe(true)
    expect(m.weight.every((x) => x === 0)).toBe(true)
    expect(() =>
      paths(recording, () => ({ ...e, matches: { target: new Int32Array(68), weight: m.weight } })),
    ).toThrow(/未禁用/)
  })
  it('同一静音前后分别起音，最后的半帧按时长截断', () => {
    const scores = new Float32Array(keys * 5)
    const selected = 60 - lowestKey
    scores[selected] = 1
    scores[keys + selected] = 1
    scores[2 * keys + selected] = -1
    scores[3 * keys + selected] = 1
    scores[keys * 4 + selected + 3] = 0.5
    expect(localChoice(scores, 43)).toEqual([
      [0, 20, 60],
      [30, 40, 60],
      [40, 43, 63],
    ])
    expect(() => localChoice(scores, 51)).toThrow()
    scores[7] = NaN
    expect(() => localChoice(scores, 43)).toThrow()
  })
})
