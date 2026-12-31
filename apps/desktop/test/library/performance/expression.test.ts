import { expect, test } from 'vitest'
import { buildSong } from '../../../src/importer/files/definition'
import { demoTrack } from '../../../src/library/score/phrasing'
import { compileScore } from '../../../src/library/score/score'
import { transpose } from '../../../src/piano/demo/fingering'
import { recommendScore } from '../../../src/piano/tones/recommendation'
import { sing } from '../../../src/transcribe/pipeline/vocalScore'
import { pack, revise, unpack } from '../../../../../tools/converter/src/score'

const take = () => {
  let phase = 0
  const pcm = Float32Array.from({ length: 32000 }, (_, i) => {
    const time = i / 8000
    const hz = (time < 2 ? 220 : 246.94) * 2 ** ((0.35 * Math.sin(2 * Math.PI * time * 5)) / 12)
    phase += (2 * Math.PI * hz) / 8000
    return time % 2 < 1.6 ? (0.07 + (time % 2) * 0.13) * Math.sin(phase) : 0
  })
  const { phrasing, expression } = sing(pcm)
  return { phrasing, expression }
}
const metadata = { title: '春天', author: '测试', format: 'JSON' as const, backing: true }
const sheet = { bpm: 120, sections: [{ name: '练习', bars: ['C 12345671', 'G 12345671'] }] }

test('原速示范保留音内的颤音和渐强，移八度只改变基音，弹唱伴奏不套用人声', () => {
  const track = take()
  const song = buildSong({ ...metadata, sheet: { ...sheet, ...track } }, 'import')
  expect(song.legacyVoice).toBe(true)
  expect(song.vocal?.demo).toBeUndefined()
  expect(song.solo.demo).toHaveLength(2)
  const first = song.solo.demo![0]!
  expect(first.midi).toBe(57)
  const curve = first.expression!
  expect(Math.max(...curve.cents)).toBeGreaterThan(20)
  expect(Math.min(...curve.cents)).toBeLessThan(-20)
  expect(curve.levels.at(-6)!).toBeGreaterThan(curve.levels[3]! + 0.2)
  expect(transpose(song.solo, 1).demo![0]).toEqual({ ...first, midi: 69 })
  expect(song.solo.demo![1]!.start - first.seconds).toBeGreaterThan(0.3)
})

test('旧版自动谱可恢复人声，转谱工具手工校正的音不会被自动分析覆盖', () => {
  const old = { ...sheet, phrasing: [[0, 400, 48, 75]] }
  expect(buildSong({ ...metadata, sheet }).legacyVoice).toBe(true)
  expect(buildSong({ ...metadata, sheet: old }).legacyVoice).toBe(true)
  expect(buildSong({ ...metadata, sheet: { ...old, title: '校对过' } }).legacyVoice).toBe(false)
  const draft = unpack(buildSong({ ...metadata, sheet: { ...sheet, ...take() } }))
  const bars = draft.bars.slice()
  bars[0] = { ...bars[0]!, slots: bars[0]!.slots.slice() }
  bars[0].slots[0] = { midi: 62, velocity: 85 }
  const edited = revise(draft, { bars }, 0)
  const again = buildSong({ ...metadata, sheet: pack(edited) })
  expect(again.solo.demo?.[0]?.expression).toBeUndefined()
  expect(again.solo.demo?.at(-1)?.expression).toEqual(draft.expression![1])
  expect(revise(draft, { bpm: 99 }, 0).expression).toBeUndefined()
})

test('异常曲线不干扰示范轨基本音符', () => {
  const good = { step: 0.02, cents: [-10, 25], levels: [0.8, 1.2] }
  for (const bad of [
    null,
    [],
    { ...good, step: 0 },
    { ...good, levels: [1, 1.3] },
    { ...good, cents: [Infinity, 1] },
    { ...good, cents: [-45] },
  ]) {
    expect(demoTrack([[0, 40, 64, 70]], [bad])[0]?.expression).toBeUndefined()
  }
  expect(demoTrack([[0, 40, 64, 70]], [good, good])[0]?.expression).toBeUndefined()
  expect(demoTrack([[0, 40, 64, 70]], [good])[0]?.expression).toEqual(good)
})

test('紧凑表情行与普通曲线使用同一份长度、范围和可选字段校验', () => {
  const row = [0.02, [-10, 25], [0.8, 1.2], [50, 64], -23, null, -1, 0, 1.35, -0.3]
  const read = (curve: unknown) => demoTrack([[0, 40, 64, 70]], [curve])[0]!.expression
  expect(read(row)).toEqual({
    step: 0.02,
    cents: [-10, 25],
    levels: [0.8, 1.2],
    brightness: [50, 64],
    backingDb: -23,
    pianoAccentDb: -1,
    pianoDipDb: 0,
    pianoBalanceDb: 1.35,
    pianoDampDb: -0.3,
  })
  const changed = (i: number, value: unknown) => row.map((n, j) => (j === i ? value : n))
  for (const bad of [row.slice(1), [...row, 0], changed(0, 0.01), changed(1, [1, 351])])
    expect(read(bad)).toBeUndefined()
  expect(read(changed(4, 6))?.pianoBalanceDb).toBeUndefined()
  expect(read(changed(9, 6))?.pianoDampDb).toBeUndefined()
})

test('推荐以实际发声为准，区分人声常用音域、键盘映射和演奏八度', () => {
  const score = compileScore([[[60, null, null, null, null, null, null, null], [64]]], 120)
  const guide = (midi: number) =>
    recommendScore({
      ...score,
      demo: demoTrack([
        [0, 50, 60, 70],
        [80, 1990, midi, 80],
      ]),
    })
  expect(guide(48)).toMatchObject({ tone: 'cello', range: 'C2 – E4', melody: 'C3', register: 0 })
  expect(guide(79)).toMatchObject({ tone: 'flute', range: 'C4 – E6', melody: 'G5', register: 0 })
  expect(guide(60).range).toEqual(guide(64).range)
  expect(guide(60).melody).not.toEqual(guide(64).melody)
  const low = compileScore([[[36, null, null, null, null, null, null, null], [64]]], 120)
  expect(recommendScore(low)).toMatchObject({ register: 1, melody: 'C3', octave: -1 })
  expect(recommendScore(low, true).register).toBe(0)
})
