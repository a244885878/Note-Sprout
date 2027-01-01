import type { Boundary } from '../evidence/boundary.ts'
import type { Transfer } from '../evidence/pitch/transfer.ts'
import { close, crossing, type Active, type Path, type Start } from './score.ts'

export type TransferMode = 'prefix' | 'joint'

// 换键能抵消一部分短音代价。只把前一个音单独收声时的第一名送去换键，
// 可能遗漏接上后反而更好的起点。等两侧都算完才比较，平分沿用原次序。
export function jointTransfer(
  state: Active | undefined,
  paths: Path[],
  link: Transfer,
  i: number,
  edge: Boundary,
  duration: number,
) {
  let best = crossing(paths, link, i, edge)
  if (!state) return best
  const sum = state.sum
  function consider(start: Start) {
    if (start.at > link.left) return
    // close 会合并成熟起点，不得改动仍被其他转移共用的活动列表。
    const previous = close({ sum, recent: [start] }, link.from, i, duration)
    if (!previous) return
    const candidate = crossing([previous], link, i, edge)
    if (candidate && (!best || candidate.value > best.value)) best = candidate
  }
  if (state.transfer?.mature) consider(state.transfer.mature)
  for (const start of state.recent) consider(start)
  return best
}
