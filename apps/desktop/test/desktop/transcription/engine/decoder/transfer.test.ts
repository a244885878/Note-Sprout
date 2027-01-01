import { expect, it } from 'vitest'
import {
  close,
  crossing,
  type Active,
  type Start,
} from '../../../../../electron/renderer/transcription/engine/decoder/score.ts'
import { jointTransfer } from '../../../../../electron/renderer/transcription/engine/decoder/transfer.ts'

const edge = { onset: 0.8, repeat: 0, detached: false }
const link = (i: number) => ({ from: 62, to: 65, left: i - 5, right: i + 5, strength: 1 })
const note = (at: number, value: number): Start => ({
  at,
  value,
  edge,
  fee: 0,
  previous: undefined,
})

it('单独收声时领先的长音与接到下一键后领先的短音分别保留', () => {
  const long = note(0, 0),
    short = note(8, 1)
  const active: Active = { sum: 2, recent: [long, short], transfer: {} }
  const best = close(active, 62, 14, 1000)!
  expect(best.last!.start).toBe(long)
  const pre = crossing([best], link(14), 14, edge)!
  const joint = jointTransfer(active, [best], link(14), 14, edge, 1000)!
  expect(joint.previous!.start).toBe(short)
  expect(joint.value).toBeGreaterThan(pre.value)
  expect(active.recent).toEqual([long, short])
  expect(close(active, 62, 14, 1000)).toEqual(best)
})

it('普通成熟前缀不能转接时，保留可接的较早起点，不重复使用滑入或同键再起', () => {
  const a = note(0, 1),
    b = { ...note(1, 3), landing: 7 },
    c = { ...note(2, 2), leadIn: 4 }
  const d = { ...note(3, 4), previous: { key: 62, start: a, end: 3 } }
  const s: Active = { sum: 0, recent: [a, b, c, d], transfer: {} }
  const p = close(s, 62, 60, 1000)!
  expect(p.last!.start).toBe(d)
  expect(s.recent).toHaveLength(0)
  expect(s.transfer?.mature).toBe(a)
  expect(crossing([p], link(60), 60, edge)).toBeUndefined()
  expect(jointTransfer(s, [p], link(60), 60, edge, 1000)?.previous?.start).toBe(a)
})

it('合并前缀与保留全部活动起点逐项求最大值一致，包括短音、滑音、未唱完和不合格的候选', () => {
  const s: Active = { sum: 0, recent: [], transfer: {} }
  const all: Start[] = []
  for (let t = 0; t < 135; t++) {
    const a = note(t, Math.sin(t * 2.1) + t / 60)
    if (t % 5 === 0) a.leadIn = 4
    if (t % 7 === 0) a.landing = 9
    if (t % 4 === 0) a.until = t + 11
    if (t % 3 === 0) a.core = { until: t + 7, strength: 0.74 }
    if (t % 6 === 0) a.edge = { ...edge, onset: 0 }
    all.push(a)
    s.recent.push(a)
    s.sum += Math.cos(t)
    const i = t + 1
    const best = close(s, 62, i, 1600)
    const combined = jointTransfer(s, best ? [best] : [], link(i), i, edge, 1600)
    let brute: Start | undefined
    for (const start of all) {
      const take = close({ sum: s.sum, recent: [start] }, 62, i, 1600)
      const next = take && crossing([take], link(i), i, edge)
      if (next && (!brute || next.value > brute.value)) brute = next
    }
    expect(combined?.value).toBe(brute?.value)
    expect(combined?.previous?.start).toBe(brute?.previous?.start)
  }
})
