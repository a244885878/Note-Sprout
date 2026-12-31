import { expect, test } from 'vitest'
import {
  applyDynamics,
  balanceStrokes,
  measurePower,
  stroke,
  vocalStrokes,
} from '../../../src/importer/performance/performanceDynamics'
import { readExpression } from '../../../src/library/score/expression'
import type { Phrasing } from '../../../src/library/score/phrasing'
import { demoTrack } from '../../../src/library/score/phrasing'
import { pianoContour, pianoJoin } from '../../../src/piano/demo/vocalPiano'

const notes: Phrasing = [
  [0, 200, 60, 74],
  [200, 400, 60, 73],
  [650, 850, 62, 76],
]

test('残留的低频和齿音不填平元音之间的气口，重新测量没有上一次的滤波状态', () => {
  const pcm = new ArrayBuffer(22050 * 2)
  const raw = new DataView(pcm)
  for (let i = 0; i < 22050; i++) {
    const t = i / 22050
    const voice = t < 0.17 || t > 0.22 ? Math.sin(2 * Math.PI * 330 * t) : 0
    const noise = Math.sin(2 * Math.PI * 42 * t) + Math.sin(2 * Math.PI * 8350 * t)
    raw.setInt16(2 * i, Math.round(8000 * (noise + voice)), true)
  }
  const mixed = measurePower(22050, (i) => raw.getInt16(2 * i, true) / 32768)
  const filtered = vocalStrokes(pcm, notes)
  expect(stroke(mixed, notes, 0).dip).toBeLessThan(3)
  expect(filtered[0]!.dip).toBeGreaterThan(12)
  expect(vocalStrokes(pcm, notes)).toEqual(filtered)
})

test('同键实测相对轻重，长换气和弱底噪截断相邻力度约束', () => {
  const played = [{ attack: -20, dip: 2 }, { attack: -20 }, { attack: -25 }]
  const sung = [{ attack: -13, dip: 12 }, { attack: -19 }, { attack: -13 }]
  const gains = balanceStrokes(notes, sung, played)
  expect(gains[0]!.pianoBalanceDb).toBeGreaterThan(0)
  expect(gains[1]!.pianoBalanceDb).toBe(-gains[0]!.pianoBalanceDb)
  expect(gains[0]!.pianoDampDb).toBe(5.5)
  expect(gains[2]!.pianoBalanceDb).toBe(0)
  const breath = balanceStrokes(notes, [{ attack: -13, dip: 25 }, ...sung.slice(1)], played)
  expect(breath.every((x) => x.pianoBalanceDb === 0)).toBe(true)
  expect(breath[0]!.pianoDampDb).toBe(5.5)
  const quiet = balanceStrokes(notes, [{ attack: -48 }, ...sung.slice(1)], played)
  expect(quiet.every((x) => x.pianoBalanceDb === 0)).toBe(true)
  expect(
    balanceStrokes(notes, played, played).every(
      (x) => x.pianoBalanceDb === 0 && x.pianoDampDb === undefined,
    ),
  ).toBe(true)
})

test('同键的元音窗恰好落在辅音上时，保留原分轨实测连续的字尾', () => {
  const legato = {
    step: 0.01,
    levels: Array(20).fill(1),
    cents: Array(20).fill(0),
    brightness: Array(20).fill(25),
    backingDb: -26,
    pianoDipDb: 0,
  }
  const voice = [{ attack: -19, dip: 5.6 }, { attack: -18 }, { attack: -20 }]
  const piano = [{ attack: -19, dip: 0.7 }, { attack: -18 }, { attack: -20 }]
  const calibrate = (pianoDipDb?: number) =>
    applyDynamics(notes, [{ ...legato, pianoDipDb }, legato, null], voice, piano)
  expect(calibrate(0)[0]).toMatchObject({ pianoDipDb: 0 })
  expect(
    (calibrate(0)[0] as typeof legato & { pianoDampDb?: number }).pianoDampDb ?? 0,
  ).toBeLessThan(0.5)
  expect(calibrate(8)[0]).toMatchObject({ pianoDampDb: 5.5 })
  expect(calibrate()[0]).toMatchObject({ pianoDampDb: 5.5 })
  expect(voice[0]!.dip).toBe(5.6)
})

test('复听只回填剩余偏差，已平衡的前后音保留原有力度与制音', () => {
  const curve = {
    step: 0.01,
    levels: Array(20).fill(1),
    cents: Array(20).fill(0),
    brightness: Array(20).fill(24),
    backingDb: -23,
    pianoBalanceDb: 1.6,
    pianoDampDb: 2.4,
  }
  const voice = [{ attack: -19, dip: 8 }, { attack: -20 }, { attack: -21 }]
  const curves = [curve, { ...curve, pianoBalanceDb: -2.1 }, null]
  expect(applyDynamics(notes, curves, voice, voice, true)).toEqual(curves)
  const even = voice.map(() => ({ attack: -19, dip: 0 }))
  const large = [{ attack: -13, dip: 14 }, { attack: -24 }, { attack: -21 }]
  const result = applyDynamics(notes, curves, large, even, true)
  expect(result[0]).toMatchObject({ pianoBalanceDb: 2.5, pianoDampDb: 5.5 })
  expect(result[1]).toMatchObject({ pianoBalanceDb: -2.5 })
  expect(result[2]).toBeNull()
  expect(curve.pianoBalanceDb).toBe(1.6)
})

test('分块电平与整曲对齐，首末和短转音不会读到窗口之外', () => {
  const play = (i: number) => (i < 22050 * 0.17 || i >= 22050 * 0.21 ? 0.25 : 0.0125)
  const power = measurePower(22050, play)
  const chunk = measurePower(22050, play, 359000)
  const aligned: Phrasing = notes.map(([a, b, k, v]) => [a + 359000, b + 359000, k, v])
  const first = stroke(power, notes, 0)
  expect(stroke(chunk, aligned, 0)).toEqual(first)
  expect(first.attack).toBeCloseTo(-12.04, 1)
  expect(first.dip).toBeGreaterThan(18)
  expect(stroke(power, notes, 1)).not.toHaveProperty('dip')
  expect(Number.isFinite(stroke(power, [[970, 1000, 58, 65]], 0).attack)).toBe(true)
})

test('只有保留分轨信息的表情可用有限的轻重和收弦修正，变速续播的折点递增', () => {
  const curve = {
    step: 0.01,
    cents: Array(20).fill(0),
    levels: Array(20).fill(0.95),
    brightness: Array(20).fill(40),
    backingDb: -24,
    pianoBalanceDb: 0.35,
    pianoDampDb: 2,
  }
  expect(
    readExpression({ ...curve, pianoBalanceDb: 3, pianoDampDb: Infinity }, 200),
  ).not.toHaveProperty('pianoBalanceDb')
  expect(readExpression({ ...curve, backingDb: undefined }, 200)).not.toHaveProperty('pianoDampDb')
  const [first, next] = demoTrack(notes, [curve, curve, null])
  const points = pianoContour(first!.expression!, pianoJoin(first!, next))!
  expect(
    points.every(({ time, db }, i) => Number.isFinite(db) && time > (points[i - 1]?.time ?? -1)),
  ).toBe(true)
  expect(points.at(-1)?.db).toBe(-2)
  expect(pianoContour(first!.expression!, pianoJoin(first!))).toBeUndefined()
})

test('同键短元音与后面的长辅音分别测量，单个毛刺和跨休止的琴键不抬高起音', () => {
  const shape = (front: number, gap = 0, key = 60) => {
    const pair: Phrasing = [
      [0, 185, 60, 58],
      [185 + gap, 385 + gap, key, 66],
    ]
    const measure = (start: number, end: number) => ((start + end) / 2 < front ? -16 : -32)
    return stroke(measure, pair, 0).attack
  }
  expect(shape(70) - shape(70, 0, 62)).toBeGreaterThan(1.6)
  expect(shape(70) - shape(70, 0, 62)).toBeLessThanOrEqual(2.5)
  expect(shape(40)).toBeCloseTo(shape(40, 0, 62))
  expect(shape(70, 55)).toBeCloseTo(shape(70, 55, 62))
  expect(shape(150)).toBeCloseTo(shape(150, 0, 62))
})
