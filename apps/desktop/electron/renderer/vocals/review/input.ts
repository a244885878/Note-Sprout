import { originalFile } from '../../../../src/collection/store/cache'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { readPhrasing } from '../../../../src/library/score/phrasing'
import { recoverPcm } from '../../../../src/transcribe/layers/residual'
import { inspect } from '../../import/review'
import { boundaries, type Item, type Source } from '../analysis/changes'
import { pitches } from '../analysis/pitch'
import { layers } from '../analysis/layers'
import { runSyllables } from '../workers/runSyllables'
import type { Draft, Mode } from './draft'

export const vocalRate = 22050
export function canRecover(source: Source) {
  return source.data.backing && !source.data.sheet.title
}

export async function readStem(input: File, signal: AbortSignal, stereo = false) {
  const invalid = new Error('请选择 6 分钟以内、从曲首对齐的单声道或双声道 PCM16 WAV。')
  if (input.size <= 44 || input.size > 64 * 1024 * 1024 || !/\.wav$/i.test(input.name))
    throw invalid
  const buffer = await input.arrayBuffer()
  signal.throwIfAborted()
  const header = new DataView(buffer)
  const id = (at: number) => String.fromCharCode(...new Uint8Array(buffer, at, 4))
  if (id(0) !== 'RIFF' || id(8) !== 'WAVE' || header.getUint32(4, true) + 8 !== buffer.byteLength)
    throw invalid
  let channels = 0,
    rate = 0
  for (let i = 12; i + 8 <= buffer.byteLength;) {
    const size = header.getUint32(i + 4, true)
    const start = i + 8
    if (start + size > buffer.byteLength) throw invalid
    if (id(i) === 'fmt ') {
      if (
        size < 16 ||
        header.getUint16(start, true) !== 1 ||
        header.getUint16(start + 14, true) !== 16
      )
        throw invalid
      channels = header.getUint16(start + 2, true)
      rate = header.getUint32(start + 4, true)
    }
    if (id(i) === 'data') {
      if (
        (channels !== 1 && channels !== 2) ||
        rate < 8000 ||
        rate > 192000 ||
        size % (channels * 2) ||
        !size ||
        size > rate * 360 * channels * 2
      )
        throw invalid
      if (channels === (stereo ? 2 : 1) && rate === vocalRate)
        return new Int16Array(buffer.slice(start, start + size))
      let audio
      try {
        audio = await new OfflineAudioContext(1, 1, vocalRate).decodeAudioData(buffer)
      } catch {
        throw invalid
      }
      signal.throwIfAborted()
      if (audio.numberOfChannels !== channels || audio.duration > 360) throw invalid
      const a = audio.getChannelData(0),
        b = audio.getChannelData(channels - 1)
      const sample = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32768)))
      if (!stereo) return Int16Array.from(a, (v, j) => sample((v + b[j]!) / 2))
      const pcm = new Int16Array(a.length * 2)
      for (let j = 0; j < a.length; j++) {
        pcm[j * 2] = sample(a[j]!)
        pcm[j * 2 + 1] = sample(b[j]!)
      }
      return pcm
    }
    i = start + size + (size % 2)
  }
  throw invalid
}

export type Session = Draft & { mode: Mode; items: Item[] }
export async function prepare(
  source: Source,
  file: File | undefined,
  signal: AbortSignal,
  mode: Mode,
): Promise<Session> {
  return analyze(await loadSource(source, file, signal), mode, signal)
}

export async function loadSource(
  source: Source,
  file: File | undefined,
  signal: AbortSignal,
): Promise<Draft> {
  const notes = readPhrasing(source.data.sheet.phrasing, 360)
  if (!notes?.length) throw new Error('请选一份有逐音时间的谱。')
  const backing = source.data.backing ? await originalFile('backing:' + source.id) : undefined
  signal.throwIfAborted()
  const samples = backing && (await readBacking(backing))
  if (source.data.backing && !samples) throw new Error('曲库里的伴奏不完整，请重新导入。')
  let voice: Int16Array
  if (file) voice = await readStem(file, signal)
  else {
    const original = canRecover(source) && backing ? await originalFile(source.id) : undefined
    signal.throwIfAborted()
    const recovered = original && backing && (await recoverPcm(original, backing, signal))
    if (!recovered) throw new Error('无法从这首曲子恢复人声，请选择单独的人声 WAV。')
    voice = new Int16Array(recovered)
  }
  signal.throwIfAborted()
  if (
    (samples && Math.abs(samples.byteLength / 4 - voice.length) > vocalRate * 0.05) ||
    notes.at(-1)![1] > Math.ceil((voice.length * 1000) / vocalRate)
  )
    throw new Error('人声与曲谱或伴奏时长不符，请使用同一版本并保留开头的空白。')
  return { source, backing, samples, voice, notes, history: [] }
}

export async function analyze(draft: Draft, mode: Mode, signal: AbortSignal): Promise<Session> {
  signal.throwIfAborted()
  const { source, notes, voice } = draft
  let items: Item[]
  if (mode === 'syllables') items = await runSyllables(source.data.sheet, notes, voice, signal)
  else {
    const result = await inspect(mode, voice, notes, signal)
    items =
      mode === 'pitch'
        ? pitches(notes, result)
        : mode === 'layers'
          ? layers(notes, result)
          : boundaries(notes, result)
  }
  return { ...draft, mode, items }
}
