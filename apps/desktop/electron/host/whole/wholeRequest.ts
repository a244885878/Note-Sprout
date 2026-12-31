import { blockFrames, rate, type Scan } from '../meter'
import type { PreviewNote } from '../preview/previewRequest'
export type WholeRequest = {
  id: number
  frames: number
  reference: PreviewNote[]
  candidate: PreviewNote[]
}
export type Scans = { reference: Scan; candidate: Scan }
export type Chunk = { reference: Float32Array; candidate: Float32Array }
export type Side = { frames: number; notes: PreviewNote[] }
export function validBlock(index: number, frames: number) {
  return Number.isSafeInteger(index) && index >= 0 && index * blockFrames < frames
}
const piano = new Set(['piano', 'gentle', 'normal', 'firm'])
const between = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi
function valid(n: PreviewNote, frames: number) {
  return (
    !!n &&
    piano.has(n.tone) &&
    Number.isInteger(n.midi) &&
    between(n.midi, 21, 108) &&
    between(n.velocity, 0, 127) &&
    between(n.at, 0, 360) &&
    n.offset === 0 &&
    between(n.duration, 0.0299, 360.1) &&
    n.recording === undefined &&
    Math.round(n.at * rate) < frames &&
    (n.tail === undefined || between(n.tail, 0.11, 1.2))
  )
}
// 整曲只允许同一份单声部原谱和一份同键、同起音、同采样的演奏计划。不接收音频文件。
export function isWholeRequest(input: unknown): input is WholeRequest {
  if (!input || typeof input !== 'object') return false
  const { id, frames, reference, candidate } = input as WholeRequest
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    !Number.isInteger(frames) ||
    frames < rate * 0.5 ||
    frames > rate * 363 ||
    !Array.isArray(reference) ||
    !reference.length ||
    reference.length > 8000 ||
    !Array.isArray(candidate) ||
    candidate.length !== reference.length
  )
    return false
  let end = 0,
    changed = false
  for (let i = 0; i < reference.length; i++) {
    const a = reference[i]!,
      b = candidate[i]!
    if (
      !valid(a, frames) ||
      !valid(b, frames) ||
      a.tail !== undefined ||
      a.at + 1e-6 < end ||
      a.midi !== b.midi ||
      a.tone !== b.tone ||
      a.at !== b.at ||
      Math.abs(a.duration - b.duration) > 0.073
    )
      return false
    end = a.at + a.duration
    if (end > 360.001 || end > frames / rate + 1e-6) return false
    if (a.velocity !== b.velocity || a.duration !== b.duration || b.tail !== undefined)
      changed = true
  }
  return changed
}
