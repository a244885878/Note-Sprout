import { buildSong } from '../../src/importer/definition'
import { expect, test } from 'vitest'
import { readExpression } from '../../src/library/expression'
import { arrange } from '../../src/library/arrangement'
import { sing, vocalScore } from '../../src/transcribe/vocalScore'
import { leadPitch } from '../../src/transcribe/lead'
import { recommend } from '../../src/piano/recommendation'
import { pack, unpack } from '../../../../tools/converter/src/score'

const wave = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / 8000)
const model = (midi: number, frames = 188) =>
  Float32Array.from({ length: frames * 2 }, (_, i) => (i % 2 ? 0.8 : midi))
test('持续低声部保留基音，只有高音时不把低八度凭空加回来', () => {
  const pcm = Float32Array.from(
    { length: 24000 },
    (_, i) => 0.16 * wave(220, i) + (i > 8000 && i < 16000 ? 0.12 * wave(110, i) : 0),
  )
  const periodic = new Float32Array(300).fill(57)
  periodic.fill(45, 100, 200)
  const pitch = leadPitch(pcm, model(57), periodic, new Float32Array(300).fill(0.15), 0.01)
  expect(pitch[50]).toBeCloseTo(57)
  expect(pitch[150]).toBeCloseTo(45)
  expect(pitch[250]).toBeCloseTo(57)
})
test('把短促的八度误判接回连续旋律，保留真正换气和真实的八度跳进', () => {
  const pcm = Float32Array.from({ length: 24000 }, (_, i) =>
    i >= 11200 && i < 12800 ? 0 : 0.22 * wave(i < 11200 ? 220 : 440, i),
  )
  const detected = model(57)
  detected[70] = 69
  detected[72] = 69
  for (let i = 188; i < detected.length; i += 2) detected[i] = 69
  const { notes, expression } = sing(pcm, detected)
  expect(notes.map((n) => n.midi)).toEqual([57, 69])
  expect(notes[1]!.start - notes[0]!.end).toBeGreaterThan(0.16)
  for (const [i, curve] of expression.entries()) {
    const n = notes[i]!
    expect(readExpression(curve, Math.round(1000 * (n.end - n.start)))).toEqual(curve)
    expect(curve.brightness?.length).toBe(curve.cents.length)
  }
})
test('低音 D1 和分解和弦的休止随谱保存，手写谱继续保留原有弹唱节奏', () => {
  const band = (fn: (i: number) => number) =>
    Float32Array.from({ length: 32000 }, (_, i) => (i < 16000 ? fn(i) : 0))
  const bass = band((i) => wave(36.71, i))
  const harmony = band((i) => 0.15 * (wave(293.66, i) + wave(369.99, i) + wave(440, i)))
  const voice = Float32Array.from({ length: 32000 }, (_, i) => wave(220, i) * 0.17)
  const data = vocalScore({ bass, harmony, voice, tempo: 120, rhythm: bass })
  const restored = (sheet: Record<string, unknown>) =>
    buildSong({ format: 'JSON', title: '低音练习', author: '测试', sheet, backing: true })
  expect(restored(data).legacyVoice).toBe(true)
  expect(restored({ ...data, title: '手动校正' }).legacyVoice).toBe(false)
  expect(restored({ ...data, vocalAnalysis: 'swift-1' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-2' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-3' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-4' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-5' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-6' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-7' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-8' }).legacyVoice).toBe(true)
  expect(restored({ ...data, vocalAnalysis: 'swift-9' }).legacyVoice).toBe(false)
  expect(restored({ ...data, title: '手动校正', vocalAnalysis: 'swift-8' }).legacyVoice).toBe(false)
  expect(restored({ ...data, title: '手动校正', vocalAnalysis: 'swift-7' }).legacyVoice).toBe(false)
  expect(restored({ ...data, title: '手动校正', vocalAnalysis: 'swift-6' }).legacyVoice).toBe(false)
  expect(restored({ ...data, title: '手动校正', vocalAnalysis: 'swift-5' }).legacyVoice).toBe(false)
  expect(restored({ ...data, title: '手动校正', vocalAnalysis: 'swift-4' }).legacyVoice).toBe(false)
  const song = arrange({ ...data, title: '低音练习', author: '测试' })
  expect(song.harmony[0]!.chords).toEqual(['D', 'D'])
  expect(song.vocal.notes[0]!.key.midi % 12).toBe(2)
  expect(song.vocal.measures[1]!.every((n) => n.rest)).toBe(true)
  expect(arrange(pack(unpack(song))).vocal.notes).toEqual(song.vocal.notes)
  const row = data.sections[0]!.bars[0]!
  row.strum = [-1, 70, 0, 0, 0, 0, 0, 0]
  expect(() => arrange({ ...data, title: '坏节奏', author: '测试' })).toThrow('节奏')
})
test('中音区密集唱句优先连奏，长低音和弹唱分开推荐', () => {
  const quick = Array.from({ length: 15 }, (_, i) => ({
    midi: 56 + (i % 7),
    seconds: i % 2 ? 0.12 : 0.55,
  }))
  expect(recommend(quick, false, true).tone).toBe('saxophone')
  expect(recommend(quick, true, true).tone).toBe('acoustic')
  expect(
    recommend(
      quick.map((n) => ({ ...n, midi: 49 })),
      false,
      true,
    ).tone,
  ).toBe('clarinet')
})
