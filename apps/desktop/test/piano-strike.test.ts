import { expect, test } from 'vitest'
import type { DemoEvent } from '../src/library/phrasing'
import { pianoStrike, planStrikes } from '../src/piano/strike'

const silence = new DataView(new ArrayBuffer(4 * 22050))
const curve = { step: 0.01, levels: [1], cents: [0], brightness: [20], backingDb: -24 }
const first = { start: 0, seconds: 0.2, midi: 60, velocity: 74, expression: curve }
const second = { ...first, start: 0.2, seconds: 0.34, velocity: 62 }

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

function strike(note = second, previous: DemoEvent = first, buffer = sample()) {
  const plan = planStrikes([previous, note], silence)
  return pianoStrike(plan.get(note.start)!, 'normal', buffer, note.velocity, 0, 0)
}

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
