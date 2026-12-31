import { expect, test } from 'vitest'
import { bandWindow } from '../../../src/band/recording/recordingPcm'
import { demoTrack, type DemoEvent, type Phrasing } from '../../../src/library/score/phrasing'
import { stringOffset } from '../../../src/piano/sound/stringOffset'
import { colorStrike, pianoStrike, planStrikes } from '../../../src/piano/sound/strike'
import { addContour, pianoContour, pianoJoin } from '../../../src/piano/demo/vocalPiano'

const silence = new DataView(new ArrayBuffer(4 * 22050))
const curve = { step: 0.01, levels: [1], cents: [0], brightness: [20], backingDb: -24 }
const first = { start: 0, seconds: 0.2, midi: 60, velocity: 74, expression: curve }
const second = { ...first, start: 0.2, seconds: 0.34, velocity: 62 }
const measured = {
  ...curve,
  levels: Array(20).fill(1),
  brightness: Array(20).fill(20),
  cents: Array(20).fill(0),
}

function beat(low: number, high: number, from = 0, phase = -1) {
  const view = new DataView(new ArrayBuffer(silence.byteLength))
  for (let i = Math.round(22050 * from); i < 22050; i++) {
    const angle = (2 * Math.PI * i) / 22050
    const value = Math.round(low * Math.sin(86 * angle) + high * Math.sin(1800 * angle))
    view.setInt16(4 * i, value, true)
    view.setInt16(4 * i + 2, phase * value, true)
  }
  return view
}

test('低频按实际落键窗口分声道测量，不能把下一拍算给短音', () => {
  const bassLevel = (pcm: DataView, start: number, seconds: number) =>
    bandWindow(pcm, start, seconds, 'bass')?.level
  const kick = beat(18000, 0, 0.4)
  expect(bassLevel(kick, 0.31, 0.08)).toBeLessThan(-90)
  const level = bassLevel(kick, 0.4, 0.2)!
  expect(level).toBeGreaterThan(-10)
  for (const band of ['hammer', 'bass', 'rim'] as const) {
    const sample = beat(12000, 5400, 0.42)
    expect(bandWindow(sample, 0.4, 0.2, band)?.head).toBe(
      bandWindow(sample, 0.4, 0.04, band)?.level,
    )
    expect(bandWindow(sample, 0.4, 0.025, band)?.head).toBe(
      bandWindow(sample, 0.4, 0.025, band)?.level,
    )
  }
  expect(level).toBe(bassLevel(beat(18000, 0, 0.4, 1), 0.4, 0.2))
  expect(bassLevel(beat(0, 18000), 0.4, 0.2)).toBeLessThan(level - 20)
  expect(bassLevel(kick, 1, 0.1)).toBeUndefined()
})

test('伴奏低频和中高频同时抢占弱音才突出琴身，不叠加到强击或高音', () => {
  const both = beat(18000, 6500)
  const saved = both.buffer.slice(0)
  const focus = (pcm: DataView, velocity = 48, midi = 58) => {
    const weak = { ...first, midi, velocity }
    const plan = planStrikes([weak], pcm).get(0)!
    return pianoStrike(plan, 'gentle', sample(), velocity, 0, 0).focusDb
  }
  expect(focus(beat(18000, 0))).toBe(0)
  expect(focus(beat(0, 6500))).toBe(0)
  expect(focus(both)).toBeGreaterThan(3)
  expect(focus(both, 88)).toBe(0)
  expect(focus(both, 48, 76)).toBe(0)
  expect(new Uint8Array(both.buffer)).toEqual(new Uint8Array(saved))
})

test('同一句的经过音放松触键，休止、大跳和人工修谱都切断前音的余韵', () => {
  const left = { ...first, expression: { ...measured, pianoDipDb: 0 } }
  const right = { ...second, midi: 62, seconds: 0.16, expression: measured }
  const plans = (b: DemoEvent, pcm = silence) => planStrikes([left, b], pcm)
  const flow = plans(right)
  expect(flow.get(0)!.carry).toBeGreaterThan(0)
  expect(flow.get(right.start)!.relax).toBeGreaterThan(0)
  expect(plans(right, beat(18000, 6500)).get(right.start)!.relax).toBe(0)
  for (const b of [
    { ...right, start: 0.65 },
    { ...right, midi: 72 },
    { ...right, expression: curve },
    { ...right, expression: undefined },
  ]) {
    expect(plans(b).get(0)!.carry).toBe(0)
    expect(plans(b).get(b.start)?.relax ?? 0).toBe(0)
  }
})

test('连续滑入和离开主音只改变琴槌与收声，短颤音、无声尾帧和整音偏移不算滑音', () => {
  const stable = Array(36).fill(0)
  function play(cents: number[], quiet = 0) {
    const phrase = {
      ...measured,
      cents,
      brightness: Array(36).fill(32),
      levels: stable.map((_, i) => (i >= 36 - quiet ? 0.12 : 1)),
      pianoDipDb: 0,
      backingDb: -32,
    }
    const note = { ...first, start: 0.2, seconds: 0.36, expression: phrase }
    const notes = [
      { ...first, midi: 59, expression: measured },
      note,
      { ...second, midi: 62, start: 0.56, expression: measured },
    ]
    const snapshot = structuredClone(notes)
    const plan = planStrikes(notes, silence).get(note.start)!
    expect(notes).toEqual(snapshot)
    return plan.motion!
  }
  const even = play(stable)
  const scoop = play([...Array(9).fill(-175), ...stable.slice(9)])
  const fall = play([...stable.slice(0, 17), ...Array(19).fill(185)], 9)
  const head = (points: typeof even) =>
    Math.min(...points.filter((p) => p.time < 0.036).map((p) => p.db))
  const tail = (points: typeof even) =>
    Math.min(...points.filter((p) => p.time > 0.12).map((p) => p.db))
  expect(head(scoop)).toBeLessThan(head(even) - 1)
  expect(tail(fall)).toBeLessThan(Math.min(-2, tail(even) - 1))
  expect(play([...stable.slice(0, 33), -191, -172, -168])).toEqual(even)
  expect(play([...stable.slice(0, 26), ...Array(10).fill(190)], 10)).toEqual(even)
  expect(play(stable.map((_, i) => (i % 2 ? 176 : -179)))).toEqual(even)
  expect(play(Array(36).fill(-180))).toEqual(even)
})

test('前音真换气、四度跳进或后音明显更轻时，踏板不拖着前一键', () => {
  function pedal(dip: number, midi: number, velocity: number) {
    const a = { ...first, expression: { ...measured, pianoDipDb: dip } }
    const b = { ...second, midi, velocity, expression: measured }
    return planStrikes([a, b], silence).get(0)!.pedal
  }
  const carry = pedal(0, 62, 74)
  expect(carry).toBeGreaterThan(0)
  expect(pedal(0, 62, 39)).toBeLessThan(0.35 * carry)
  expect(pedal(0, 65, 74)).toBe(0)
  expect(pedal(9, 62, 74)).toBe(0)
})

test('紧跟的短音要深换气时，前一键不越过它的尾音', () => {
  const left = { ...first, expression: { ...measured, backingDb: -32, pianoDipDb: 0 } }
  const next = (pianoDipDb: number, seconds: number) =>
    planStrikes(
      [left, { ...second, midi: 62, seconds, expression: { ...measured, pianoDipDb } }],
      silence,
    ).get(0)!
  expect(next(0, 0.18).carry).toBeGreaterThan(0.3)
  expect(next(13, 0.18).carry).toBe(0)
  expect(next(13, 0.55).carry).toBe(next(0, 0.55).carry)
})

test('同键长辅音已收声时，交界两边都轻也不再托起前一声', () => {
  const curve = {
    ...measured,
    backingDb: -31,
    pianoDipDb: 0,
    levels: [...Array(23).fill(1), ...Array(16).fill(0.09)],
  }
  const note = { ...first, seconds: 0.39, expression: curve }
  const next = {
    ...second,
    start: 0.39,
    expression: measured,
    restrike: { touch: 0.5, quick: 0, softer: 0, separation: 0, contrastDb: 0 },
  }
  const released = {
    ...next,
    restrike: { ...next.restrike, release: { duration: 0.16, dropDb: 11 } },
  }
  const joined = planStrikes([note, next], silence).get(0)!
  const plan = planStrikes([note, released], silence).get(0)!
  expect(plan.pedal).toBeLessThan(joined.pedal * 0.6)
  const ending = { from: 0.2, end: 0.27, gain: 0.2, early: true }
  const contour = pianoContour(curve, pianoJoin(note, released), ending, plan)!
  expect(Math.max(...contour.filter((p) => p.time > 0.34).map((p) => p.db))).toBeLessThan(2.5)
})

test('相同力度的短音也按实测重音提前让给下一颗弱键，手动校音不动', () => {
  const from = {
    ...first,
    expression: { ...measured, backingDb: -31, pianoAccentDb: 2, pianoBalanceDb: 1 },
  }
  const to = { ...second, midi: 62, velocity: from.velocity, expression: from.expression }
  const phrase = planStrikes([from, to], silence).get(0)!
  const weak = { ...to, expression: { ...from.expression, pianoAccentDb: -2, pianoBalanceDb: -1 } }
  const lifted = planStrikes([from, weak], silence).get(0)!
  expect(lifted.carry).toBeLessThan(0.6 * phrase.carry)
  expect(lifted.motion!.at(-1)!.db).toBeLessThan(-1.7)
  expect(
    planStrikes([from, { ...weak, expression: undefined }], silence).get(0)!.motion,
  ).toBeUndefined()
})

test('续播不重放触键，晚到的收声从原位置开始，不提前压低音身', () => {
  const left = { ...first, expression: measured }
  const join = pianoJoin(left)
  const motion = [
    { time: 0.017, db: -4 },
    { time: 0.078, db: 1.2 },
    { time: 0.15, db: -0.42 },
    { time: 0.2, db: -3 },
  ]
  const normal = pianoContour(measured, join, undefined, { motion, pedal: 0 })
  const resume = pianoContour(measured, join, undefined, { motion, pedal: 0 }, true)
  expect(pianoContour(measured, join, undefined, { motion: [], pedal: 0 }, true)).toBeUndefined()
  expect(normal).toEqual(motion)
  expect(resume?.[0]).toEqual({ time: 0.1, db: 0 })
  expect(resume?.slice(1)).toEqual(motion.slice(2))
})

test('元音已经提前结束时从收声处续播，不把音量拉回一次再衰减', () => {
  const curve = {
    ...measured,
    backingDb: -31,
    levels: [...Array(7).fill(1.2), ...Array(12).fill(0.13)],
  }
  const track = Array.from({ length: 5 }, (_, i) => ({
    ...first,
    start: i * 0.19,
    seconds: 0.19,
    velocity: 50,
    expression: curve,
    restrike:
      i === 3
        ? {
            touch: 0.6,
            quick: 0.2,
            softer: 0,
            separation: 0,
            contrastDb: 0,
            release: { duration: 0.12, dropDb: 12 },
          }
        : undefined,
  }))
  const note = track[2]!
  const plan = planStrikes(track, beat(0, 650)).get(note.start)!
  const join = pianoJoin(note, track[3])
  const at = (time: number, resume: boolean) => {
    const shape = pianoContour(curve, join, undefined, plan, resume)!
    return addContour(shape, [{ time, db: 0 }]).find((p) => p.time === time)!.db
  }
  expect(at(0.11, false)).toBeLessThan(-6)
  for (const time of [0.1, 0.11, 0.125, 0.14])
    expect(at(time, true)).toBeCloseTo(at(time, false), 5)
})

test('同键中途续播保留上一遍的音身与琴弦衰减，只略过起音', () => {
  const curve = {
    ...measured,
    backingDb: -31,
    pianoDipDb: 0,
    levels: Array(40).fill(1),
    cents: Array(40).fill(0),
    brightness: Array(40).fill(40),
  }
  const track = Array.from({ length: 5 }, (_, i) => ({
    start: i * 0.4,
    seconds: 0.4,
    velocity: 50,
    midi: 69,
    expression: curve,
  }))
  const join = pianoJoin(track[2]!, track[3])
  const plan = planStrikes(track, beat(0, 650)).get(track[2]!.start)!
  expect(plan.phrase.room).toBeGreaterThan(0)
  for (const fall of [1.48, -1.7]) {
    const contour = (resume: boolean) =>
      pianoContour(curve, join, undefined, plan, resume, { early: 0.7, fall, pulse: 1.35 })!
    const tail = contour(false).filter((p) => p.time >= 0.14)
    expect(tail.some((p) => p.time === 0.3)).toBe(true)
    expect(contour(true).filter((p) => p.time >= 0.14)).toEqual(tail)
  }
})

test('尖短鼓点先避开击打瞬间，底鼓尾音经过时仍让琴头露出来', () => {
  const note = { ...first, velocity: 50, expression: measured }
  const phrase = (low: number, high: number) => {
    const pcm = beat(low, high)
    new Uint8Array(pcm.buffer).fill(0, Math.floor(22050 * 0.036) * 4)
    return planStrikes([note], pcm).get(0)!
  }
  const clap = phrase(7900, 4700)
  const kick = phrase(20700, 1740)
  expect(clap.drum).toBeGreaterThan(0.42)
  expect(clap.motion![0]!.db).toBeLessThan(0)
  expect(kick.motion![0]!.db).toBeGreaterThan(0)
  const peak = (points: NonNullable<typeof clap.motion>) =>
    points.reduce((a, b) => (a.db > b.db ? a : b))
  expect(peak(clap.motion!).db).toBeGreaterThan(1.15)
  expect(peak(clap.motion!).time).toBeGreaterThanOrEqual(0.02)
  expect(peak(clap.motion!).time).toBeLessThan(peak(kick.motion!).time)
  expect(phrase(0, 6000).drum).toBe(0)
})

test('避开军鼓和底鼓的频段不同，只在击弦时补清晰度', () => {
  const note = { ...first, velocity: 49, expression: measured }
  function strikeAgainst(low: number, high: number) {
    const plan = planStrikes([note], beat(low, high)).get(0)!
    return pianoStrike(plan, 'gentle', sample(), note.velocity, 0, 0)
  }
  const kick = strikeAgainst(19100, 1900)
  const snare = strikeAgainst(12900, 7300)
  expect(kick.focusHz).toBeLessThan(snare.focusHz)
  expect(kick.focusDb).toBeGreaterThan(1)
  expect(snare.transientDb).toBeGreaterThan(kick.transientDb)
  expect(snare.tailDb).toBeLessThan(snare.bodyDb)
  expect(snare.cutoff).toBeLessThan(strikeAgainst(0, 7300).cutoff)
  expect(strikeAgainst(0, 7300).tailDb).toBe(strikeAgainst(0, 7300).bodyDb)
  expect(strikeAgainst(0, 7300).transientDb).toBe(0)
})

test('短同键保留元音再收弦，已测到连唱的弱尾不补第二次制音', () => {
  const repeated = {
    ...second,
    expression: measured,
    restrike: {
      touch: 0.3,
      quick: 1,
      softer: 0,
      separation: 0,
      contrastDb: 0,
      release: { duration: 0.11, dropDb: 12 },
    },
  }
  function ending(dip?: number) {
    const left = { ...first, expression: { ...measured, pianoDipDb: dip } }
    const plan = planStrikes([left, repeated], silence).get(0)!
    return plan.motion?.filter((p) => p.time >= 0.11 && p.db < -1) ?? []
  }
  expect(ending()).toHaveLength(1)
  expect(ending()[0]!.time).toBeLessThan(first.seconds)
  expect(ending(9)[0]!.db).toBeLessThan(-3)
  expect(ending(0)).toEqual([])
  for (const seconds of [0.15, 0.182, 0.225, 0.279, 0.28, 0.33]) {
    const left = { ...first, seconds, expression: { ...measured, backingDb: -32 } }
    const right = { ...repeated, start: seconds }
    const motion = planStrikes([left, right], silence).get(0)!.motion!
    expect(
      motion.every(({ time }, i) => time <= seconds && time > (motion[i - 1]?.time ?? 0)),
    ).toBe(true)
  }
})

test('短同键收尾的抬指不被鼓点起音覆盖，伴奏的极小波动不改变换气', () => {
  const curve = { ...measured, backingDb: -31 }
  const left = {
    ...first,
    velocity: 50,
    expression: { ...curve, levels: [...Array(9).fill(1), ...Array(11).fill(0.15)], pianoDipDb: 9 },
  }
  const right = {
    ...first,
    start: 0.2,
    velocity: 50,
    expression: curve,
    restrike: {
      touch: 0.2,
      quick: 1,
      softer: 0,
      separation: 0,
      contrastDb: 0,
      release: { duration: 0.11, dropDb: 12 },
    },
  }
  const end = (bass: number) => {
    const { motion } = planStrikes([left, right], beat(bass, 2200)).get(0)!
    return motion!.at(-1)!.db
  }
  expect(end(4879)).toBeLessThan(-7)
  expect(end(4880)).toBeCloseTo(end(4879), 2)
  expect(end(8800)).toBeLessThan(-7)
  const level = (amplitude: number) => {
    const plan = planStrikes([left, right], beat(0, amplitude)).get(0)!
    const points = pianoContour(left.expression, pianoJoin(left, right), undefined, plan)!
    return addContour(points, [{ time: 0.18, db: 0 }]).find((p) => p.time === 0.18)!.db
  }
  expect(bandWindow(beat(0, 4952), 0, 0.2, 'hammer')!.level).toBeLessThan(-19.5)
  expect(bandWindow(beat(0, 4953), 0, 0.2, 'hammer')!.level).toBeGreaterThan(-19.5)
  expect(level(4952)).toBeCloseTo(level(4953), 2)
})

test('同键只在同一乐句内接续。后音更弱时缩短交叠，真换气和缺少表情均不借弦', () => {
  const a = { ...first, expression: { ...measured, pianoDipDb: 0.4 } }
  const b = {
    ...second,
    velocity: 76,
    expression: measured,
    restrike: { touch: 0.9, quick: 0, softer: 0, separation: 0, contrastDb: 0 },
  }
  const plan = planStrikes([a, b], silence)
  const weak = planStrikes([a, { ...b, velocity: 44 }], silence)
  expect(plan.get(b.start)!.stringFrom).toBe(a.start)
  expect(plan.get(a.start)!.carry).toBeGreaterThan(weak.get(a.start)!.carry)
  for (const start of [
    { ...a, expression: { ...measured, pianoDipDb: 13 } },
    { ...a, midi: 59 },
    { ...a, seconds: 0.13 },
    { ...a, expression: curve },
  ])
    expect(planStrikes([start, b], silence).get(b.start)?.stringFrom).toBeUndefined()
})

test('按录音中的实际周期对齐同键余振，分开检查左右声道，找不到可用的余振则保留完整击弦', () => {
  const rate = 24000
  const wave = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * i) / 120))
  const signal = {
    sampleRate: rate,
    numberOfChannels: 2,
    getChannelData: (channel: number) => (channel ? wave : new Float32Array(rate)),
  }
  const old = { buffer: signal, speed: 1, offset: 0, start: 2 }
  const time = (oldTime: number) => stringOffset(old, signal, 200, 1, 2 + oldTime)
  expect(time(0.22)).toBeCloseTo(0, 4)
  expect(time(0.2225)).toBeCloseTo(0.0025, 4)
  expect(time(0.2225)).toBeLessThan(0.005)
  expect(time(1.8)).toBe(0)
  expect(time(-0.01)).toBe(0)
  expect(
    stringOffset(old, { ...signal, getChannelData: () => new Float32Array(0) }, 200, 1, 2.21),
  ).toBe(0)
})

function sample(hammer = 0.5) {
  const pcm = new Float32Array(2400).fill(0.25)
  pcm.fill(0, 0, 144)
  pcm.fill(hammer, 144, 552)
  return {
    sampleRate: 24000,
    numberOfChannels: 1,
    duration: 0.1,
    getChannelData: () => pcm,
  }
}

test('强键短暂转到邻音再回来时放缓击弦，休止、手改和跳进阻断联系', () => {
  const expression = { ...measured, backingDb: -33 }
  const key = { ...first, velocity: 82, expression }
  const passing = { ...key, midi: 57, start: 0.2 }
  const end = { ...key, start: 0.4 }
  function plan(mid: DemoEvent, last: DemoEvent = end) {
    return planStrikes([key, mid, last], beat(0, 550)).get(last.start)!
  }
  const active = plan(passing)
  const aside = { ...active, phrase: { ...active.phrase, repeated: 0, strongReturn: 0 } }
  const tone = (note: typeof active, layer: 'firm' | 'normal') =>
    pianoStrike(note, layer, sample(), end.velocity, 0, 0)
  expect(tone(active, 'firm').bodyDb).toBeLessThan(tone(aside, 'firm').bodyDb)
  expect(tone(active, 'normal')).toEqual(tone(aside, 'normal'))
  const join = pianoJoin(end, undefined)
  const shape = (note: typeof active) => pianoContour(expression, join, undefined, note)!
  const at = (note: typeof active, time: number) => shape(note).find((p) => p.time === time)!.db
  expect(at(active, 0.035)).toBeLessThan(at(aside, 0.035))
  expect(at(active, 0.14)).toBeGreaterThan(at(aside, 0.14))
  expect(at(active, 0.3)).toBe(at(aside, 0.3))
  expect(plan({ ...passing, midi: key.midi }).phrase.strongReturn).toBeGreaterThan(0)
  expect(plan(passing, { ...end, velocity: 54 }).phrase.strongReturn).toBe(0)
  expect(plan({ ...passing, seconds: 0.1 }).phrase.repeated).toBe(0)
  expect(plan({ ...passing, expression: undefined }).phrase.repeated).toBe(0)
  expect(plan({ ...passing, midi: 52 }).phrase.repeated).toBe(0)
})

// 同一组音沿时间轴平移，琴槌的力度不能随浮点秒的尾差改变。
function touchAt({
  gap = 0,
  shift = 0,
  before = 200,
  after = 200,
  tail = 0,
  head = 0,
  dip,
}: {
  gap?: number
  shift?: number
  before?: number
  after?: number
  tail?: number
  head?: number
  dip?: number
}) {
  let pos = shift
  const notes: Phrasing = [58, 60, 60, 62, 63].map((key, i) => {
    if (i === 2) pos += gap
    const start = pos
    pos += i === 1 ? before : i === 2 ? after : 200
    return [start, pos, key, 86]
  })
  const curves = notes.map(([a, b], i) => {
    const n = Math.ceil((b - a) / 10)
    const levels = Array<number>(n).fill(1)
    if (i === 1 && tail) levels.fill(0.12, -tail)
    if (i === 2 && head) levels.fill(0.12, 0, head)
    return {
      ...measured,
      levels,
      brightness: Array(n).fill(35),
      cents: Array(n).fill(0),
      backingDb: -31,
      pianoDipDb: i === 1 ? dip : undefined,
    }
  })
  const track = demoTrack(notes, curves)
  const key = track[2]!
  const plan = planStrikes(track, silence).get(key.start)!
  const shape = pianoContour(key.expression!, pianoJoin(key, track[3]), undefined, plan)
  function db(time: number) {
    if (!shape) return 0
    return addContour(shape, [{ time, db: 0 }]).find((point) => point.time === time)!.db
  }
  return { ...plan.phrase, db, restrike: key.restrike, gap: pianoJoin(track[1]!, key).gap }
}

test('25 毫秒休止与 85 毫秒换气不随整句平移改变，接近换气时逐步松手', () => {
  const original = touchAt({ gap: 25, tail: 12 })
  expect(original.restrike).toBeUndefined()
  expect(touchAt({ gap: 24, tail: 12 }).restart).toBeCloseTo(1, 6)
  for (const shift of [0, 15, 100, 137]) {
    const repeat = touchAt({ gap: 25, tail: 12, shift })
    expect(repeat.gap).toBe(0.025)
    expect(repeat.restart).toBe(0)
    expect(repeat.db(0.01)).toBeCloseTo(original.db(0.01), 6)
    expect(touchAt({ gap: 85, shift }).strongReturn).toBeCloseTo(0, 6)
  }
  expect(touchAt({ gap: 75 }).strongReturn).toBeCloseTo(0.5, 6)
  expect(touchAt({ gap: 65 }).strongReturn).toBeCloseTo(1, 6)
})

test('跨在同键交界两侧的气口也能阻断连击，不把普通轻声当作收声', () => {
  expect(touchAt({ tail: 5, head: 5, dip: 21.3 }).strongReturn).toBe(0)
  expect(touchAt({ dip: 19 }).strongReturn).toBe(0)
  expect(touchAt({ tail: 5, head: 5 }).strongReturn).toBe(0)
  expect(touchAt({ tail: 5, head: 0 }).strongReturn).toBeGreaterThan(0.9)
  expect(touchAt({ dip: 12 }).strongReturn).toBeCloseTo(0.5)
  expect(touchAt({ dip: 2 }).strongReturn).toBeCloseTo(1)
})

test('连续回键的时值和辅音长度只差一毫秒时，槌头不出现突变', () => {
  const before = touchAt({ before: 125, tail: 7 })
  const after = touchAt({ before: 126, tail: 7 })
  expect(before.restart).toBe(0)
  expect(after.restart).toBeGreaterThan(0)
  expect(Math.abs(before.db(0.019) - after.db(0.019))).toBeLessThan(0.15)
  expect(
    Math.abs(touchAt({ after: 110 }).db(0.01) - touchAt({ after: 111 }).db(0.01)),
  ).toBeLessThan(0.15)
  expect(touchAt({ after: 111 }).strongReturn).toBeLessThan(0.03)
})

test('琴头只在低鼓与中高频同时遮挡时突出，极短音、强击和手改音保持原样', () => {
  const key = { ...first, velocity: 58, expression: measured }
  const amount = (pcm: DataView, note: DemoEvent = key) =>
    planStrikes([note], pcm).get(note.start)!.masked
  const collision = beat(13200, 5400)
  expect(amount(collision)).toBeGreaterThan(0.75)
  expect(amount(beat(0, 5400))).toBe(0)
  expect(amount(beat(13200, 0))).toBe(0)
  expect(amount(beat(13200, 5400, 0.22))).toBe(0)
  expect(amount(collision, { ...key, seconds: 0.1 })).toBe(0)
  expect(amount(collision, { ...key, midi: 73 })).toBe(0)
  expect(amount(collision, { ...key, velocity: 88 })).toBe(0)
  expect(amount(collision, { ...key, expression: curve })).toBe(0)
})

test('避开鼓声的琴头在 75 毫秒内恢复，续播只接入原来的音身', () => {
  const key = { ...first, velocity: 62, expression: measured }
  const plan = planStrikes([key], beat(13000, 6800)).get(0)!
  const strike = pianoStrike(plan, 'normal', sample(), key.velocity, 0, 0)
  const isolated = {
    ...strike,
    focusDb: 0,
    bodyDb: 0,
    tailDb: 0,
    transientDb: 0,
    shadeDb: 0,
    hammerDb: 0,
  }
  const changes: number[][] = []
  const add = (...values: number[]) => changes.push(values)
  const filter = {
    type: '',
    frequency: { value: 0 },
    Q: { value: 0 },
    gain: { setValueAtTime: add, linearRampToValueAtTime: add },
  }
  const source = {
    context: { createBiquadFilter: () => filter },
    connect: (target: unknown) => target,
  } as unknown as AudioNode
  expect(colorStrike(source, isolated, 3, true)).toBe(source)
  expect(changes).toHaveLength(0)
  expect(colorStrike(source, isolated, 3, false)).toBe(filter)
  expect(filter.type).toBe('peaking')
  expect(filter.frequency.value).toBe(strike.edgeHz)
  expect(strike.edgeDb).toBeGreaterThan(0)
  expect(changes).toEqual([
    [strike.edgeDb, 3],
    [strike.edgeDb, 3.029],
    [0, 3.075],
  ])
  expect(colorStrike(source, { ...isolated, tailDb: -2 }, 3, true)).toBe(filter)
  expect(filter.type).toBe('highshelf')
  expect(changes).toHaveLength(3)
})

function strike(note = second, previous: DemoEvent = first, buffer = sample()) {
  const plan = planStrikes([previous, note], silence)
  return pianoStrike(plan.get(note.start)!, 'normal', buffer, note.velocity, 0, 0)
}

test('同键连奏保留轻触，手改音、单个音和续播不会补一次起音', () => {
  const line = Array.from({ length: 4 }, (_, i) => ({
    ...first,
    start: i * 0.2,
    expression: { ...measured, backingDb: -32, pianoDipDb: 0 },
  }))
  const note = line[2]!
  const tone = (track: DemoEvent[]) =>
    pianoStrike(
      planStrikes(track, beat(0, 440)).get(note.start)!,
      'normal',
      sample(),
      note.velocity,
      0,
      0,
    )
  const played = tone(line)
  expect(played.hammerDb).toBeGreaterThan(0)
  expect(played.hammerDb).toBeLessThan(played.shadeDb)
  expect(played.decay.pulse).toBeGreaterThan(0)
  expect(tone([note]).hammerDb).toBe(0)
  expect(tone([{ ...line[1]!, expression: undefined }, note]).hammerDb).toBe(0)
  const changes: number[][] = []
  const add = (...args: number[]) => changes.push(args)
  const filter = {
    type: '',
    frequency: { value: 0 },
    gain: { value: 0, setValueAtTime: add, linearRampToValueAtTime: add },
  }
  const output = {
    context: { createBiquadFilter: () => filter },
    connect: () => filter,
  } as unknown as AudioNode
  colorStrike(output, played, 2, false)
  expect(filter.type).toBe('highshelf')
  const start = changes[1]![0]!
  const end = changes[3]![0]!
  expect(changes[2]![0]).toBeGreaterThan(Math.min(start, end))
  expect(changes[2]![0]).toBeLessThan(Math.max(start, end))
  expect(changes[3]![1]).toBeCloseTo(2.058)
  changes.length = 0
  colorStrike(output, played, 2, true)
  expect(changes).toHaveLength(0)
  expect(filter.gain.value).toBe(played.tailDb)
})

test('同键连唱只收琴槌高频，短字保留比长字更多的起音', () => {
  const same = strike(second, { ...first, expression: { ...curve, pianoDipDb: 0 } })
  const long = strike()
  const short = strike({ ...second, seconds: 0.14 })
  expect(same.shadeDb).toBeGreaterThan(0)
  expect(same.attackTrimDb).toBe(0)
  expect(short.attackTrimDb).toBeLessThan(long.attackTrimDb / 2)
  expect(short.shadeDb).toBeCloseTo(long.shadeDb)
  expect(long.bodyDb).toBe(0)
})

test('轻重只在连奏的相邻音间分配，每对改变量相反，休止两边互不牵连', () => {
  const soft = { ...second, velocity: 34 }
  const stop = { ...first, start: 0.74 }
  const plan = planStrikes([first, soft, stop], silence)
  const left = plan.get(first.start)!
  const right = plan.get(soft.start)!
  expect(left.pairDb).toBeLessThan(0)
  expect(right.pairDb).toBe(-left.pairDb)
  expect(right.pairDb).toBeLessThan(0.16)
  expect(plan.get(stop.start)?.pairDb).toBeCloseTo(0)
  const hit = (layer: 'gentle' | 'normal') =>
    pianoStrike(right, layer, sample(), soft.velocity, 0, 0)
  expect(hit('gentle').shadeDb).toBeLessThan(hit('normal').shadeDb)
  expect(hit('gentle').attackTrimDb).toBeLessThan(hit('normal').attackTrimDb)
})

test('以实录槌头和音身的能量差决定轻触幅度，换气、跳进和手动校音不套用前一字', () => {
  const light = strike(second, first, sample(0.13))
  const hard = strike(second, first, sample(0.45))
  expect(light.attackTrimDb).toBeLessThan(hard.attackTrimDb)
  expect(hard.trimDb).toBeLessThan(0.6)
  for (const prev of [
    { ...first, midi: 50 },
    { ...first, seconds: 0.04 },
    { ...first, expression: undefined },
  ]) {
    expect(strike(second, prev)).toMatchObject({ shadeDb: 0, attackTrimDb: 0, trimDb: 0 })
  }
  expect(planStrikes([{ ...first, expression: undefined }], silence).size).toBe(0)
})
test('同键短句用附近数个音决定落指，短辅音不连踏板，休止和手工修改截断影响', () => {
  const note = {
    ...first,
    velocity: 73,
    expression: { ...measured, backingDb: -36, pianoDipDb: 9 },
  }
  const before = { ...note, start: 0 }
  const between = { ...note, start: 0.21 }
  const after = { ...note, start: 0.44 }
  const next = { ...note, start: 0.67 }
  function plan(track: DemoEvent[]) {
    return planStrikes(track, silence).get(after.start)!
  }
  const alone = plan([after])
  const line = plan([before, between, after, next])
  expect(line.phrase.opening).toBeGreaterThan(plan([between, after]).phrase.opening)
  expect(line.phrase.opening).toBeGreaterThan(alone.phrase.opening)
  expect(line.carry).toBe(0)
  expect(line.pedal).toBe(0)
  const touch = (p: typeof line) => pianoStrike(p, 'normal', sample(), after.velocity, 0, 0)
  expect(touch(line).shadeDb).toBeGreaterThan(touch(alone).shadeDb)
  expect(plan([before, { ...between, expression: undefined }, after]).phrase.opening).toEqual(
    alone.phrase.opening,
  )
  expect(plan([{ ...before, seconds: 0.09 }, after]).phrase.opening).toEqual(alone.phrase.opening)
  expect(plan([{ ...between, midi: 54 }, after]).phrase.opening).toEqual(alone.phrase.opening)
  expect(plan([{ ...between, expression: curve }, after]).phrase.opening).toEqual(
    alone.phrase.opening,
  )
  const loud = planStrikes([before, between, after, next], beat(16000, 7200))
  expect(loud.get(after.start)!.phrase.opening).toBe(0)
})

test('同键有真换气时重拾字头，连唱或只闪过一小段辅音仍然贴键', () => {
  const curve = { ...measured, backingDb: -34, pianoDipDb: 0 }
  const prev = { ...first, seconds: 0.35, expression: curve }
  const next = { ...first, start: 0.36, seconds: 0.19, expression: curve }
  const strike = (duration: number, dropDb = 11, gap = 0.01, velocity = next.velocity) => {
    const note = {
      ...next,
      velocity,
      start: prev.seconds + gap,
      restrike: {
        touch: 0.7,
        quick: 0.2,
        softer: 0,
        separation: 0,
        contrastDb: 0,
        release: { duration, dropDb },
      },
    }
    const group = [
      prev,
      note,
      ...[1, 2, 3].map((i) => ({ ...next, start: note.start + i * next.seconds })),
    ]
    const plan = planStrikes(group, silence)
    const tone = plan.get(note.start)!
    const points = pianoContour(curve, pianoJoin(note, group[2]), undefined, tone)!
    return {
      opening: points.find((p) => p.time === 0.01)!.db,
      stop: plan.get(0)!.phrase.stop,
      restart: tone.phrase.restart,
    }
  }
  const flow = strike(0.034)
  const spoken = strike(0.145)
  expect(spoken.stop).toBeGreaterThan(0.6)
  expect(spoken.restart).toBeGreaterThan(0.95)
  expect(spoken.opening - flow.opening).toBeGreaterThan(2)
  expect(strike(0.14, 2)).toEqual(flow)
  const light = strike(0.14, 4.2)
  expect(light.opening).toBeGreaterThan(flow.opening)
  expect(light.opening).toBeLessThan(spoken.opening)
  expect(strike(0.14, 11, 0.045).restart).toBe(0)
  expect(strike(0.14, 11, 0.6).stop).toBe(0)
  // 长辅音后的轻字沿用本身的同键力度，不再叠加一次重新发力。
  const soft = strike(0.16, 11, 0.01, 62)
  const middle = strike(0.16, 11, 0.01, 71)
  expect(soft.restart).toBeLessThan(0.05)
  expect(soft.stop).toBeLessThan(0.05)
  expect(middle.restart).toBeGreaterThan(soft.restart)
  expect(middle.restart).toBeLessThan(spoken.restart)
  expect(strike(0.16, 11, 0.01, 85).restart).toBe(spoken.restart)
  expect(strike(0.16, 3, 0.01, 62)).toEqual(strike(0.034, 11, 0.01, 62))
})

test('短音结束后有真休止时慢放制音器，连续轻同键提前让出位置，人工修订不参与', () => {
  const curve = { ...measured, backingDb: -34, pianoDipDb: 0 }
  const left = { ...first, seconds: 0.18, velocity: 79, expression: curve }
  const right = {
    ...first,
    start: 0.193,
    velocity: 48,
    expression: curve,
    restrike: { touch: 0.68, quick: 0.29, softer: 0.82, separation: 0, contrastDb: 0 },
  }
  const plan = (b: DemoEvent) => {
    const track = [left, b, { ...first, expression: curve, start: b.start + 0.21 }]
    const p = planStrikes(track, silence).get(0)!
    const contour = pianoContour(curve, pianoJoin(left, b), undefined, p)
    const points = addContour(contour ?? [{ time: 0, db: 0 }], [{ time: left.seconds, db: 0 }])
    return { p: p.phrase, drop: points.find((pt) => pt.time === left.seconds)!.db }
  }
  const weak = plan(right)
  expect(weak.p.ending).toBe(0)
  expect(weak.drop).toBeLessThan(plan({ ...right, velocity: 75 }).drop - 2)
  expect(plan({ ...right, start: 0.94 }).p.ending).toBeGreaterThan(0.18)
  expect(plan({ ...right, start: 0.94, expression: undefined }).p.ending).toBe(0)
  expect(plan({ ...right, midi: 63 }).p.yieldToNext).toBe(0)
  expect(plan({ ...right, start: 0.28 }).p.yieldToNext).toBe(0)
})

test('底鼓遮住的弱音保留音身，短军鼓只强调起音，强音保持原来的释放', () => {
  const note = { ...first, velocity: 52, expression: measured }
  const tone = (lo: number, hi: number, velocity = note.velocity, rim = 0) => {
    const samples = beat(lo, hi)
    // 另叠加 36 ms 的高频短响，与持续的弦乐区别。
    for (let i = 0; rim && i < 0.036 * 22050; i++) {
      const v =
        samples.getInt16(4 * i, true) + Math.round(rim * Math.sin((2 * Math.PI * 4100 * i) / 22050))
      samples.setInt16(4 * i, v, true)
      samples.setInt16(4 * i + 2, -v, true)
    }
    const plan = planStrikes([{ ...note, velocity }], samples).get(0)!
    return pianoStrike(plan, 'normal', sample(), velocity, 0, 0)
  }
  const kick = tone(18100, 2100)
  expect(kick.tailDb).toBeGreaterThan(kick.bodyDb * 0.82)
  expect(kick.bass).toBeGreaterThan(0.65)
  expect(kick.clap).toBeLessThan(0.15)
  const clap = tone(12000, 7000, 52, 9500)
  expect(clap.clap).toBeGreaterThan(0.58)
  expect(clap.bass).toBeLessThan(0.1)
  expect(clap.tailDb).toBeLessThan(clap.bodyDb * 0.71)
  expect(tone(18000, 7100, 88)).toMatchObject({ clap: 0, bass: 0 })
  expect(tone(0, 7100)).toMatchObject({ clap: 0, bass: 0 })
})

test('底鼓提前退去时把重心留给还在唱的元音，字尾收声或强击时不再托尾', () => {
  const sustained = beat(16384, 2380)
  const short = beat(0, 2380)
  const split = 4 * Math.round(0.08 * 22050)
  new Uint8Array(short.buffer, 0, split).set(new Uint8Array(sustained.buffer, 0, split))
  const stroke = (pcm: DataView, decay = false, velocity = 51) => {
    const note = {
      ...first,
      velocity,
      expression: {
        ...measured,
        levels: measured.levels.map((v, i) => (decay && i > 8 ? 0.1 : v)),
      },
    }
    return planStrikes([note], pcm).get(0)!
  }
  const late = (plan: ReturnType<typeof stroke>) =>
    Math.max(0, ...(plan.motion ?? []).filter((p) => p.time > 0.12).map((p) => p.db))
  expect(late(stroke(short))).toBeGreaterThan(late(stroke(sustained)) + 1.2)
  expect(late(stroke(short, true))).toBe(0)
  expect(late(stroke(short, false, 85))).toBe(0)
  expect(stroke(short).maskDb).toBeGreaterThan(0.4)
  expect(stroke(beat(0, 2380)).maskDb).toBe(0)
  expect(stroke(short, false, 76).maskDb).toBe(0)
  expect(stroke(silence).maskDb).toBe(0)
})

test('同键短音只在前半段有清楚的元音时集中触键，随即给下一击让出气口', () => {
  const curve = {
    ...measured,
    backingDb: -30,
    pianoDipDb: 0,
    levels: Array.from({ length: 18 }, (_, i) => (i < 7 ? 1.2 : 0.19)),
  }
  const before = { ...first, seconds: 0.17, expression: curve }
  const note = { ...before, start: 0.18, seconds: 0.18, velocity: 43 }
  const next = {
    ...before,
    start: 0.37,
    restrike: {
      touch: 0.6,
      quick: 0.3,
      softer: 0,
      separation: 0,
      contrastDb: 0,
      release: { duration: 0.108, dropDb: 12 },
    },
  }
  function profile(velocity: number) {
    const middle = { ...note, velocity }
    const track = [before, middle, next, { ...before, start: 0.55 }, { ...before, start: 0.72 }]
    const plan = planStrikes(track, silence).get(middle.start)!
    const points = pianoContour(curve, pianoJoin(middle, next), undefined, plan)!
    for (let i = 1; i < points.length; i++)
      expect(points[i]!.time).toBeGreaterThan(points[i - 1]!.time)
    const at = (time: number) =>
      addContour(points, [{ time, db: 0 }]).find((p) => p.time === time)!.db
    return at(0.043) - at(0.124)
  }
  expect(profile(43)).toBeGreaterThan(profile(78) + 3)
})
