import { voicings, type Harmony } from '../../../src/library/score/arrangement'
import type { DemoTrack } from '../../../src/piano/demo/legato'

// 根据谱表的半小节和声及原生分句，只对稳定的和弦音安排有限余响。
// 输出为松键至收音的秒数，0 沿用原声阻尼。不会产生新的触键或全局踩踏指令。
export function pedalling(
  track: DemoTrack,
  plan: Int32Array,
  harmony: Harmony[] | undefined,
  eighth: number,
) {
  const tails = new Float64Array(track.length)
  if (!harmony?.length || !Number.isFinite(eighth) || eighth <= 0) return tails
  const halfBar = eighth * 4
  const chords = harmony.flatMap((b) => b.chords)
  const masks = chords.map((c) => voicings[c].reduce<number>((m, key) => m | (1 << (key % 12)), 0))
  const changes = new Float64Array(masks.length)
  for (let j = masks.length - 1; j >= 0; j--)
    changes[j] = masks[j] === masks[j + 1] ? changes[j + 1]! : (j + 1) * halfBar
  for (const [i, note] of track.entries()) {
    const next = track[i + 1]
    const phrase = plan[i * 4]!
    if (!next || plan[i * 4 + 1] === 2 || plan[4 * i + 4] !== phrase || note.seconds < 0.115)
      continue
    const end = note.start + note.seconds
    const beat = 2 * eighth
    const gap = next.start - end
    if (gap >= Math.min(0.14, beat * 0.35)) continue
    const j = Math.floor((end - 1e-6) / halfBar)
    const mask = masks[j]
    if (!mask || !(mask & (1 << (note.midi % 12)))) continue
    // 低音与快句少延留。换和弦、同键再击、非和弦音或下句开始前必须收住。
    const accent = plan[4 * i + 1] === 1
    const wish = Math.min(
      0.48,
      beat * (accent ? 0.88 : 0.62),
      note.seconds * 0.65 + 0.12,
      note.midi < 48 ? 0.21 : 0.48,
    )
    let limit = Math.min(end + wish, changes[j]! - 0.012)
    for (let k = i + 1; k < track.length; k++) {
      const hit = track[k]!
      if (hit.start >= limit + 0.012) break
      if (
        plan[k * 4] !== phrase ||
        Math.abs(hit.midi - note.midi) < 3 ||
        !(mask & (1 << (hit.midi % 12)))
      ) {
        limit = Math.min(limit, hit.start - 0.012)
        break
      }
      // 余音至多越过下一个和弦内音，防止密集分解时渐渐堆积。
      if (k === i + 2) limit = Math.min(limit, hit.start - 0.012)
    }
    const tail = Math.floor((limit - end) * 1000) / 1000
    if (tail >= 0.14) tails[i] = tail
  }
  return tails
}

export function playedTail(tail: number | undefined, speed: number) {
  return tail ? Math.min(1.2, Math.max(0.11, tail / speed)) : undefined
}
