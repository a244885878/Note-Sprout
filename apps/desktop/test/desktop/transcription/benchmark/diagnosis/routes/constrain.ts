import type { Evidence } from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import {
  frames,
  frontier,
  type Offer,
} from '../../../../../../electron/renderer/transcription/engine/decoder/path.ts'
import { tick } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { TransferMode } from '../../../../../../electron/renderer/transcription/engine/decoder/transfer.ts'
import { account, difference, type Route } from './account.ts'
import type { Note } from '../../alignment.ts'

export type Target = { key: number; from: number; until: number }

export function target([at, , key]: Note, span: { start: number; end: number }): Target {
  if (at < span.start || at >= span.end) throw new Error('起点必须落在可判区内')
  return {
    key,
    from: Math.ceil(Math.max(at - 50, span.start) / tick),
    until: Math.ceil(Math.min(at + 51, span.end) / tick),
  }
}

// 只看时间时仍需要两个不同的相邻起点，不能借一次长音兼作两次弹奏。
export function connected(
  { notes }: Route,
  left: Target,
  right: Target,
  mode: 'notes' | 'timing' = 'notes',
) {
  function hit(at: number, key: number, t: Target) {
    return at >= t.from && at < t.until && (mode === 'timing' || key === t.key)
  }
  return notes.some(({ key, start }, i) => {
    const a = notes[i - 1]
    return (
      a &&
      hit(a.start.at, a.key, left) &&
      hit(start.at, key, right) &&
      (start.at - a.end) * tick <= 40
    )
  })
}

// 无条件前缀、只走过左音的前缀和已连上两音的前缀各自竞争。
// 不给指定键加分。相邻两音之间只允许保持或合法的短休止。
// 保留原解码器的合并和剪枝行为，分差描述同一搜索下的反事实，不保证全局枚举。
export function replay(
  e: Evidence,
  duration: number,
  signal?: AbortSignal,
  mode: TransferMode = 'prefix',
) {
  const at = frames(e, signal)
  const clock = e.proposals.map((_, i) => at(i))
  const main = frontier(e, duration, 'initial', undefined, mode)
  const offers = clock.map((frame) => {
    const options: Parameters<Offer>[] = []
    main.offer(frame, (key, start) => {
      options.push([key, { ...start }])
      main.enter(key, start)
    })
    main.advance(frame)
    return options
  })
  const base = main.finish()
  const original = account(e, clock, duration, base)

  function constrain(left: Target, right: Target) {
    const first = frontier(e, duration, 'branch', 40 / tick, mode)
    const both = frontier(e, duration, 'branch', undefined, mode)
    for (let i = left.from; i < clock.length; i++) {
      if (i % 128 === 0) signal?.throwIfAborted()
      const frame = clock[i]!
      if (i >= right.from) both.offer(frame, both.enter)
      if (i < right.until) {
        if (i >= right.from)
          first.offer(frame, (key, start) => {
            if (key === right.key) both.enter(key, start)
          })
        if (i < left.until)
          for (const [key, start] of offers[i]!)
            if (key === left.key) first.enter(key, { ...start })
        first.advance(frame)
      }
      if (i >= right.from) both.advance(frame)
    }
    const result = both.finish()
    if (result.value === -Infinity) return
    if (!connected(result, left, right)) throw new Error('回溯没有同时保留两个相邻起点')
    const alternate = account(e, clock, duration, result)
    return { result, gap: base.value - result.value, parts: difference(original, alternate) }
  }
  // 将窗口中的起点逐帧固定后再分别搜索，检查候选在窗口内合并是否改变结论。
  // 前缀和两音以外仍采用原搜索，不能把这一步当作所有音符的全局穷举。
  function enumerate(left: Target, right: Target) {
    let tried = 0,
      feasible = 0
    let best = Infinity
    for (let i = left.from; i < left.until; i++) {
      for (let j = right.from; j < right.until; j++) {
        if ((j - i) * tick < 30) continue
        tried++
        const pair = constrain(
          { ...left, from: i, until: i + 1 },
          { ...right, from: j, until: j + 1 },
        )
        if (!pair) continue
        feasible++
        best = Math.min(best, pair.gap)
      }
    }
    return { tried, feasible, bestGap: feasible ? best : null }
  }
  // 对已找回的起点做反向对照。按原顺序重放所有入口，只禁用该键在指定窗内的
  // 新起音，不改变发声收益，不阻止早先起音的延续，也不删除成谱中的音。
  function exclude(t: Target) {
    const branch = frontier(e, duration, 'initial', undefined, mode)
    for (const frame of clock) {
      const i = frame.i
      if (i % 128 === 0) signal?.throwIfAborted()
      branch.offer(frame, (key, start) => {
        if (key !== t.key || i < t.from || i >= t.until) branch.enter(key, start)
      })
      branch.advance(frame)
    }
    const result = branch.finish()
    if (
      result.notes.some(
        ({ key, start }) => key === t.key && start.at >= t.from && start.at < t.until,
      )
    )
      throw new Error('禁用的起音仍在回溯路径中')
    const alternate = account(e, clock, duration, result)
    return { result, gap: base.value - result.value, parts: difference(original, alternate) }
  }
  return { base, original, constrain, enumerate, exclude }
}
