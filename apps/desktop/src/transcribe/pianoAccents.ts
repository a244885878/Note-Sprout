import type { Expression } from '../library/expression'
import { pianoPresence, vocalTouch } from '../piano/vocalPiano'
import { analysisRate, type Onset } from './pitch'

type Played = Onset & { velocity: number }
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))

// 用字头至元音的前 140 ms 比较重音。高通削弱低频串音，再用差分保留
// 辅音与明亮元音的区别。拖腔长度和最后的换气不参与这一击。
function vocalAttack(voice: Float32Array, note: Onset) {
  const from = Math.round(note.start * analysisRate)
  const end = Math.min(
    voice.length,
    Math.round(Math.min(note.end, note.start + 0.14) * analysisRate),
  )
  let previous = 0,
    high = 0,
    energy = 0
  for (let i = from; i < end; i++) {
    const sample = voice[i]!
    const change = sample - previous
    high = 0.89 * (high + change)
    previous = sample
    energy += high * high + 1.5 * change * change
  }
  return 10 * Math.log10(Math.max(1e-10, energy / Math.max(1, end - from)))
}

// 根据播放端的力度曲线估计琴声的相对变化。槌头和音身补偿只作用于
// 窗口的一部分，不能把这两项当作贯穿整颗音的增益再次扣除。
function pianoAttack(velocity: number, curve: Expression) {
  const { presence, bodyLift } = pianoPresence(velocity, curve.backingDb)
  const touch = vocalTouch(curve, velocity, Math.min(1, curve.levels[0] ?? 0), presence)
  const gain = 25 * Math.log10(velocity / 70) - 17 * Math.log10(Math.max(1, velocity / 84))
  if (!touch) return gain
  const shape =
    touch.gainDb +
    0.38 * touch.hammerDb +
    presence +
    0.36 * bodyLift -
    0.4 * (curve.pianoJoinDb ?? 0)
  return gain + 0.85 * shape
}

// 同一句内只复核前后各两键。超过短气口就重新比较，弱音不再重复扣减。
// 不移动起音，不改变按键次数，也不随原唱颤音反复拉动琴声。
export function pianoAccents(notes: Played[], curves: Expression[], voice: Float32Array) {
  const local = notes.map((n, i) => ({
    sung: vocalAttack(voice, n),
    played: pianoAttack(n.velocity, curves[i]!),
  }))
  notes.forEach((note, i) => {
    let sum = 0,
      total = 1
    const current = local[i]!
    for (const direction of [-1, 1]) {
      let prior = note
      for (let j = i + direction; notes[j] && Math.abs(j - i) <= 2; j += direction) {
        const other = notes[j]!
        const gap = direction < 0 ? prior.start - other.end : other.start - prior.end
        if (Math.abs(note.start - other.start) > 0.55 || gap > 0.075) break
        const neighbor = local[j]!
        const clarity = clamp((Math.min(current.sung, neighbor.sung) + 37) / 9, 0, 1)
        const weight = clarity * (Math.abs(j - i) === 1 ? 1 : 0.45)
        const change = 0.89 * clamp(current.sung - neighbor.sung, -8, 8)
        sum += weight * clamp(change - (current.played - neighbor.played), -4, 4)
        total += weight
        prior = other
      }
    }
    let correction = clamp((0.91 * sum) / total, -1.8, 1.8)
    if (correction < 0) correction *= 0.24 + 0.76 * clamp((note.velocity - 50) / 18, 0, 1)
    const db = Math.round(correction * 10) / 10
    if (db) curves[i]!.pianoAccentDb = db
  })
}
