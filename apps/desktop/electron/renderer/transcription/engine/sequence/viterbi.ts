import { lowestKey, tick } from '../input.ts'

export type Event = [start: number, end: number, midi: number]
export type Penalties = { change: number; repeat: number }

// 每键一条已满 30 ms 的路径和两条还不能结束的路径。30 ms 是谱面存储下限。
// 状态 0 为休止，随后是成熟键、第二帧、首帧。每帧保留前驱以独立回溯同键重起。
export function search(duration: number, count: number, edges: Penalties) {
  const size = 1 + 3 * count
  const steps = Math.ceil(duration / tick)
  const parents = new Uint16Array(size * steps)
  let previous = new Float64Array(size).fill(-Infinity)
  let current = new Float64Array(size)
  previous[0] = 0
  let t = 0
  const end = new Float64Array(count + 1)
  function add(frame: Float64Array) {
    if (t >= steps || frame.length !== 3 * count) throw new Error('路径测量帧数或键数错误')
    const offset = t * size
    let best = -Infinity,
      second = -Infinity
    let firstKey = 0,
      nextKey = 0
    // 保留最高与次高收声路径，排除将目标键当成异键前驱的情况。
    for (let k = 1; k <= count; k++) {
      const score = previous[k]! + frame[3 * k - 1]!
      end[k] = score
      if (score > best) {
        second = best
        nextKey = firstKey
        best = score
        firstKey = k
      } else if (score > second) {
        second = score
        nextKey = k
      }
    }
    current[0] = Math.max(previous[0]!, best)
    parents[offset] = best > previous[0]! ? firstKey : 0
    const enough = duration - t * tick >= 30
    for (let k = 1; k <= count; k++) {
      const voice = frame[3 * (k - 1)]!
      const attack = frame[3 * (k - 1) + 1]!
      const fresh = k + count * 2
      const middle = k + count
      const other = (k === firstKey ? second : best) + edges.change
      const again = end[k]! + edges.repeat
      let start = previous[0]!
      let source = 0
      if (other > start) {
        start = other
        source = k === firstKey ? nextKey : firstKey
      }
      if (again > start) {
        start = again
        source = k
      }
      current[fresh] = enough ? start + attack + voice : -Infinity
      parents[offset + fresh] = source
      current[middle] = previous[fresh]! + voice
      parents[offset + middle] = fresh
      const held = previous[k]! > previous[middle]! ? k : middle
      current[k] = previous[held]! + voice
      parents[offset + k] = held
    }
    const old = previous
    previous = current
    current = old
    t++
  }

  function finish() {
    if (t !== steps) throw new Error('整句输入未完成')
    let state = 0
    for (let k = 1; k <= count; k++) if (previous[k]! > previous[state]!) state = k
    const score = previous[state]!
    const notes: Event[] = []
    let until = duration
    for (let i = steps - 1; i >= 0; i--) {
      if (state === 0) until = i * tick
      if (state > count * 2) {
        notes.push([i * tick, until, lowestKey + state - count * 2 - 1])
        until = i * tick
      }
      state = parents[i * size + state]!
    }
    return { notes: notes.reverse(), score }
  }
  return { add, finish }
}
