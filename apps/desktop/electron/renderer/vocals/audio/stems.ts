import { originalFile } from '../../../../src/collection/store/cache'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { accompaniment, ClipError, match, rate } from '../../compare/listening/levels'
import type { Source } from '../analysis/changes'
import { loadSource, readStem, vocalRate } from '../review/input'
import { soloVoice } from './preview'

export type Part = 'voice' | 'band'
export type Stems = { part: Part; a: Int16Array; b: Int16Array; seconds: number }

export function alignStems(part: Part, a: Int16Array, b: Int16Array): Stems {
  const interleave = part === 'band' ? 2 : 1
  const length = Math.min(a.length, b.length)
  if (
    a.length % interleave ||
    b.length % interleave ||
    Math.abs(a.length - b.length) > 0.05 * vocalRate * interleave
  )
    throw new ClipError('两份分轨时长相差超过 50 毫秒或声道不完整，请保留同一曲首。')
  const seconds = length / (vocalRate * interleave)
  if (seconds < 0.5 || seconds > 360) throw new ClipError('请选择半秒至 6 分钟的两份分轨。')
  let same = true
  for (let i = 0; i < length; i++) {
    if (a[i] !== b[i]) {
      same = false
      break
    }
  }
  if (same) throw new ClipError('两份分轨的采样相同，请换一份对照文件。')
  return { part, a, b, seconds }
}

export async function readPair(
  source: Source,
  part: Part,
  reference: File | undefined,
  candidate: File,
  signal: AbortSignal,
) {
  const band = part === 'band'
  let a: Int16Array
  if (!band) a = (await loadSource(source, reference, signal)).voice
  else if (reference) a = await readStem(reference, signal, true)
  else {
    const file = await originalFile('backing:' + source.id)
    signal.throwIfAborted()
    const view = file && (await readBacking(file))
    if (!view) throw new ClipError('曲库伴奏不可用，请选择基准伴奏 WAV。')
    a = new Int16Array(view.buffer, view.byteOffset, view.byteLength / 2)
  }
  signal.throwIfAborted()
  const b = await readStem(candidate, signal, band)
  signal.throwIfAborted()
  return alignStems(part, a, b)
}

export function stemClip({ part, a, b, seconds }: Stems, start: number) {
  const frames = Math.min(rate * 12, Math.floor((seconds - start) * rate))
  if (!Number.isFinite(start) || start < 0 || frames < rate * 0.5)
    throw new ClipError('请向前调整起点，至少保留半秒。')
  // 双方从原曲同一帧截取。只做共同的重采样和响度匹配，不自动拉伸或平移人声。
  const sample = (pcm: Int16Array) =>
    part === 'voice'
      ? soloVoice(pcm, start, frames)
      : accompaniment(new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength), start, frames)
  const reference = sample(a)
  const candidate = sample(b)
  const values = match(reference, candidate, undefined, '一版或两版在这里接近静音，请换一个起点。')
  if (reference.every((v, i) => Math.abs(v - candidate[i]!) < 1e-6))
    throw new ClipError('响度匹配后，这一段几乎相同，请换一个起点。')
  return { start, duration: frames / rate, reference, candidate, values, band: undefined }
}
