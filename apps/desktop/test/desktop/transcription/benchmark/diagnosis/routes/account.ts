import { tick } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import {
  emission,
  type Frame,
  type Note,
} from '../../../../../../electron/renderer/transcription/engine/decoder/path.ts'
import {
  contactFee,
  durationScore,
} from '../../../../../../electron/renderer/transcription/engine/decoder/score.ts'
import type { Evidence } from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'

export function components() {
  return { voice: 0, length: 0, attack: 0, change: 0, repeat: 0, contact: 0, stop: 0, gesture: 0 }
}

export type Components = ReturnType<typeof components>
export type Route = { notes: Note[]; value: number }

// 从回溯的音符重算整条路径。延长的尾音、滑出和真正休止不能重复算发声收益。
// 只要与搜索最终值不符就停止诊断，不能靠把残差分摊给某个代价项解释失分。
export function account(e: Evidence, frames: Frame[], duration: number, path: Route) {
  const parts = components()
  for (const [n, note] of path.notes.entries()) {
    const { start, key, end } = note
    const t = start.at
    const core = end - (note.release ?? 0) - (note.tail ?? 0)
    const ms = Math.min(duration, core * tick) - t * tick
    if (ms < 30 || core < (start.until ?? 0) || (start.previous?.end ?? 0) > t)
      throw new Error('路径时长或起点不合法')
    const d = durationScore(start, core, ms)
    parts.length += d.discount - d.penalty
    for (let i = t; i < core; i++) parts.voice += emission(e, i, key)
    const prior = start.previous
    if (!prior || (prior.end < t && prior.tail === undefined)) parts.attack -= start.fee
    else if (prior.key === key) parts.repeat -= start.fee
    else parts.change -= start.fee
    if (start.leadIn) parts.gesture += frames[t]!.head!.credit
    if (start.landing) parts.gesture += frames[t]!.turn!.credit
    if (note.release) parts.gesture += frames[end - 1]!.release!.value
    const next = path.notes[n + 1]
    if (note.tail !== undefined) {
      if (!next) throw new Error('延长尾音缺少后继')
      const right = next.start.at
      for (let j = right - 1; j >= core; j--) parts.contact -= contactFee(e, j, right - j)
    } else if (!next || end < next.start.at) {
      parts.stop -= 1.2 + (frames[end]?.absence ?? 0)
    }
  }
  const total = Object.values(parts).reduce((a, b) => a + b, 0)
  if (
    !Number.isFinite(total) ||
    !Number.isFinite(path.value) ||
    Math.abs(total - path.value) > 1e-6
  )
    throw new Error('路径逐项复算与原始总分不一致')
  return parts
}

export function difference(before: Components, after: Components) {
  const delta = components()
  for (const key of Object.keys(delta) as (keyof Components)[])
    delta[key] = before[key] - after[key]
  return delta
}
