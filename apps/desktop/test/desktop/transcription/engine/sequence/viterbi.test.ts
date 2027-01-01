import { expect, it } from 'vitest'
import {
  search,
  type Event,
  type Penalties,
} from '../../../../../electron/renderer/transcription/engine/sequence/viterbi'

function decode(ms: number, frames: Float64Array[], edges: Penalties) {
  const path = search(ms, frames[0]!.length / 3, edges)
  for (const frame of frames) path.add(frame)
  return path.finish()
}

// 逐段枚举所有合法开始、结束和键位，不复用动态规划里的状态或前驱选择。
function enumerate(ms: number, frames: Float64Array[], edges: Penalties) {
  let best = { score: 0, notes: [] as Event[] }
  const count = frames[0]!.length / 3
  function extend(t: number, held: number | undefined, score: number, notes: Event[]) {
    const frame = frames[t]
    if (!frame) {
      if (score > best.score) best = { score, notes }
      return
    }
    const rest = held == null ? score : score + frame[3 * held + 2]!
    extend(t + 1, undefined, rest, notes)
    for (let k = 0; k < count; k++) {
      const contact = held == null ? 0 : k === held ? edges.repeat : edges.change
      let total = rest + contact + frame[3 * k + 1]!
      for (let j = t; j < frames.length; j++) {
        total += frames[j]![k * 3]!
        const end = Math.min(ms, (j + 1) * 10)
        if (end - t * 10 >= 30) extend(j + 1, k, total, [...notes, [t * 10, end, 21 + k]])
      }
    }
  }
  extend(0, undefined, 0, [])
  return best
}

it('逐条与穷举最优解对照，包含同键再起及非整帧尾声', () => {
  let seed = 95789
  const draw = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2 ** 30 - 2
  }
  for (let test = 0; test < 90; test++) {
    const ms = 30 + ((test * 7) % 83)
    const width = 3 * (1 + (test % 3))
    const frames = Array.from({ length: Math.ceil(ms / 10) }, () =>
      Float64Array.from({ length: width }, draw),
    )
    const edges = { change: draw(), repeat: draw() }
    const expected = enumerate(ms, frames, edges)
    const found = decode(ms, frames, edges)
    expect(found.notes).toEqual(expected.notes)
    expect(found.score).toBeCloseTo(expected.score, 10)
  }
})

it('同音换字有自己的路径，不能用前一个音的时长补足末尾', () => {
  const rows = Array.from({ length: 6 }, () => Float64Array.of(1, 0, 0))
  const edges = { change: 0, repeat: 1 }
  expect(decode(60, rows, edges).notes).toEqual([
    [0, 30, 21],
    [30, 60, 21],
  ])
  expect(decode(59, rows, edges).notes).toEqual([[0, 59, 21]])
  expect(decode(60, rows, { ...edges, repeat: -1 }).notes).toEqual([[0, 60, 21]])
})

it('休止优于无证据的按键，拒绝缺帧或重复喂入', () => {
  const path = search(30, 1, { repeat: 0, change: 0 })
  expect(() => path.finish()).toThrow()
  expect(() => path.add(new Float64Array(6))).toThrow()
  for (let i = 0; i < 3; i++) path.add(new Float64Array(3))
  expect(path.finish()).toEqual({ notes: [], score: 0 })
  expect(() => path.add(new Float64Array(3))).toThrow()
})
