import type { Expression } from '../library/expression'
import { pianoPresence, vocalTouch } from '../piano/vocalPiano'
import { analysisRate, type Onset } from './pitch'

type Played = Onset & { velocity: number }
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))

// 前 10 ms 只预热高通，不把窗口切口或瞬态齿音算成重音。
// 比较接下来至 140 ms 的元音能量，少量保留亮度差异。
function vocalAttack(voice: Float32Array, note: Onset) {
  const from = Math.round(note.start * analysisRate)
  const attack = from + Math.round(0.01 * analysisRate)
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
    if (i >= attack) energy += high * high + 0.3 * change * change
  }
  return 10 * Math.log10(Math.max(1e-10, energy / Math.max(1, end - attack)))
}

// 音符的力度曲线按各自的元音归一化过，无法直接比较交界处的响度。
// 只对紧挨着的两键，回到原人声查看两侧元音之间是否真的收声。
function vocalDip(voice: Float32Array, note: Onset, next?: Onset) {
  if (!next) return
  const gap = Math.round(1000 * (next.start - note.end))
  if (
    gap < 0 ||
    gap > 20 ||
    Math.round(1000 * (note.end - note.start)) < 120 ||
    Math.round(1000 * (next.end - next.start)) < 110
  )
    return

  // 交界前后各 110 ms，每 5 ms 取一次高通后的平均功率。
  const step = Math.round(analysisRate * 0.005)
  const power = new Float64Array(44)
  let index = Math.round(next.start * analysisRate) - 22 * step
  if (index < 0 || index + power.length * step > voice.length) return
  let low = voice[index - 1] ?? 0
  for (let j = 0; j < power.length; j++) {
    let sum = 0
    for (let i = 0; i < step; i++) {
      const sample = voice[index++]!
      low += 0.1 * (sample - low)
      sum += (sample - low) ** 2
    }
    power[j] = sum / step
  }
  const mean = (start: number, length: number) =>
    power.subarray(start, start + length).reduce((sum, x) => sum + x, 0) / length
  // 与较轻一侧的元音比较，避免把重音切到弱音误判为停顿。
  const flank = Math.min(mean(2, 13), mean(29, 13))
  if (flank < 0.00015) return
  let trough = Infinity
  for (let j = 15; j <= 22; j++) trough = Math.min(trough, mean(j, 5))
  return clamp(Math.round(100 * Math.log10(flank / Math.max(trough, 1e-9))) / 10, 0, 30)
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
    const dip = vocalDip(voice, note, notes[i + 1])
    if (dip !== undefined) curves[i]!.pianoDipDb = dip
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
        const change = clamp(current.sung - neighbor.sung, -8, 8)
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
