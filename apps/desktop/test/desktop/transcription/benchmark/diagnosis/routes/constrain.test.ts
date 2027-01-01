import { it, expect } from 'vitest'
import { pair } from '../../../engine/fixture'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend'
import { decode } from '../../../../../../electron/renderer/transcription/engine/decoder/path'
import { replay, connected, target } from './constrain'
import { account } from './account'
import { frames } from '../../../../../../electron/renderer/transcription/engine/decoder/path'

const key = (at: number, k: number) => ({ from: at, until: at + 1, key: k })

it('在原先胜出的路径上重放两音，逐项总分一致且不改原路径', () => {
  const e = gather(
    pair(900, [
      { at: 100, end: 300, key: 60 },
      { at: 300, end: 540, key: 63 },
      { at: 540, end: 820, key: 61 },
    ]),
    900,
  )
  const c = replay(e, 900)
  const a = c.base.notes[0]!,
    b = c.base.notes[1]!
  const left = key(a.start.at, a.key),
    right = key(b.start.at, b.key)
  expect(connected(c.base, left, right)).toBe(true)
  const wrong = { ...right, key: right.key + 1 }
  expect(connected(c.base, left, wrong)).toBe(false)
  expect(connected(c.base, left, wrong, 'timing')).toBe(true)
  const last = c.base.notes[2]!
  expect(connected(c.base, left, key(last.start.at, last.key), 'timing')).toBe(false)
  const force = c.constrain(left, right)!
  expect(force.gap).toBeCloseTo(0, 8)
  expect(Object.values(force.parts).every((x) => Math.abs(x) < 1e-8)).toBe(true)
  expect(c.base.notes).toEqual(decode(e, 900))
  expect(c.constrain(left, right)).toEqual(force)
  const get = frames(e)
  expect(() =>
    account(
      e,
      e.proposals.map((_, i) => get(i)),
      900,
      { ...c.base, value: c.base.value + 0.1 },
    ),
  ).toThrow()
})

it('同键再起必须用两个不同候选，单个长音不能命中两次', () => {
  const e = gather(pair(800, [{ at: 0, end: 800, key: 60 }]), 800)
  const c = replay(e, 800)
  const left = key(12, 60),
    right = key(20, 60)
  expect(connected(c.base, left, right)).toBe(false)
  expect(connected(c.base, left, right, 'timing')).toBe(false)
  const forced = c.constrain(left, right)!
  expect(forced.gap).toBeGreaterThan(0)
  expect(forced.parts.repeat).toBeGreaterThan(0)
  expect(forced.parts.length).toBeGreaterThan(0)
  expect(c.constrain(left, left)).toBeUndefined()
  expect(c.constrain(left, key(14, 60))).toBeUndefined()
  expect(c.constrain(left, key(15, 60))).toBeDefined()
  expect(c.constrain(left, key(30, 90))).toBeUndefined()
})

it('两处起点各自存在但中间有强静音时保留约束下的真实代价', () => {
  const e = gather(
    pair(650, [
      { at: 0, end: 200, key: 60 },
      { at: 410, end: 610, key: 68 },
    ]),
    650,
  )
  const c = replay(e, 650)
  const fail = c.constrain(key(7, 60), key(41, 68))!
  expect(fail.gap).toBeGreaterThan(0)
  expect(fail.parts.voice).toBeGreaterThan(0)
  expect(connected(fail.result, key(7, 60), key(41, 68))).toBe(true)
  expect(connected(c.base, key(7, 60), key(41, 68))).toBe(false)
})

it('50 毫秒边界包含两端，禁止跨过遮蔽区和未满 30 毫秒的尾帧', () => {
  expect(target([100, 200, 60], { start: 0, end: 600 })).toEqual({ from: 5, until: 16, key: 60 })
  expect(target([100, 200, 60], { start: 55, end: 150 })).toEqual({ from: 6, until: 15, key: 60 })
  expect(() => target([100, 200, 60], { start: 20, end: 100 })).toThrow()
  const e = gather(pair(599, [{ at: 0, end: 599, key: 60 }]), 599)
  const c = replay(e, 599)
  expect(c.constrain(key(47, 60), key(57, 60))).toBeUndefined()
  expect(c.constrain(key(47, 60), key(56, 60))).toBeDefined()
})

it('空白没有强行填音，取消时不返回部分路径', () => {
  const e = gather(pair(700), 700)
  const c = replay(e, 700)
  expect(c.base).toEqual({ notes: [], value: 0 })
  expect(c.constrain(key(10, 60), key(20, 61))).toBeUndefined()
  expect(() => replay(e, 700, AbortSignal.abort())).toThrow()
})

it('反向复查只禁用窗内该键的起音，不截断早先的延音或改变其他键的资格', () => {
  const e = gather(
    pair(800, [
      { at: 60, end: 340, key: 60 },
      { at: 340, end: 720, key: 64 },
    ]),
    800,
  )
  const signal = new AbortController()
  const c = replay(e, 800, signal.signal)
  const original = structuredClone(c.base)
  const a = c.base.notes[0]!,
    b = c.base.notes[1]!
  const span = { from: b.start.at - 5, until: b.start.at + 6, key: b.key }
  const removed = c.exclude(span)
  expect(removed.gap).toBeGreaterThan(0)
  expect(
    removed.result.notes.some(
      (n) => n.key === b.key && n.start.at >= span.from && n.start.at < span.until,
    ),
  ).toBe(false)
  expect(Object.values(removed.parts).reduce((s, v) => s + v, 0)).toBeCloseTo(removed.gap, 7)
  expect(c.exclude({ ...span, key: a.key }).result).toEqual(original)
  expect(c.exclude({ ...span, until: b.start.at }).result).toEqual(original)
  expect(c.base).toEqual(original)
  expect(c.exclude(span)).toEqual(removed)
  signal.abort()
  expect(() => c.exclude(span)).toThrow()
})
