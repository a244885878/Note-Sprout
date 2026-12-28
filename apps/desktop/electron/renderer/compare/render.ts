import type { Song } from '../../../src/library/catalog'
import { originalFile } from '../../../src/collection/cache'
import { readBacking } from '../../../src/band/recordingPcm'
import { prepareGrand, usesGrand } from '../../../src/piano/grand'
import { createPlayer } from '../../../src/piano/sound'
import type { PreviewNote } from '../../host/previewRequest'
import type { Piano } from '../../host/piano'
import { selectSample, studio } from '../audio'
import { isPedal, withSamples, type Subject } from './subjects'
import { layered, type Bank } from '../samples/bank'
import { accompaniment, ClipError, match, rate } from './levels'

const clipSeconds = 12

export function scoreRange({ solo }: Song) {
  const last = solo.demo?.at(-1)
  const end = Math.ceil((last ? last.start + last.seconds : solo.totalSlots * solo.eighth) + 0.75)
  const first = solo.demo?.[0]?.start ?? (solo.notes.find((n) => !n.rest)?.start ?? 0) * solo.eighth
  const duration = Math.min(end, clipSeconds)
  const limit = end - duration
  return { initial: Math.max(0, Math.min(limit, Math.floor(first - 0.3))), duration, limit }
}

export async function loadBacking(song: Song, signal: AbortSignal) {
  if (!song.backing || !song.localId) return
  const wav = await originalFile('backing:' + song.localId)
  signal.throwIfAborted()
  const samples = wav && (await readBacking(wav))
  if (!samples) throw new ClipError('这首曲子的伴奏无法用于对照，请重新导入音芽伴奏 WAV。')
  return samples
}

export function plan(song: Song, start: number, duration = scoreRange(song).duration) {
  const { demo, notes, eighth, pianoPedal } = song.solo
  const from = Math.max(0, start - 2)
  const until = start + duration
  const events: PreviewNote[] = []
  const indexes: number[] = []
  const touches: number[] = []
  for (const [i, note] of (demo ?? notes).entries()) {
    const timed = 'midi' in note
    if (!timed && note.rest) continue
    const at = timed ? note.start : note.start * eighth
    if (at >= until) break
    const offset = Math.max(0, from - at)
    const held = note.seconds - offset
    if (held <= 0.01) continue
    const midi = timed ? note.midi : note.key.midi
    const velocity = timed ? note.velocity : (note.velocity * held) / note.seconds
    events.push({
      ...selectSample('piano', midi, velocity, timed ? note.expression : undefined),
      midi,
      at: Math.max(0, at - from),
      offset,
      duration: held + (timed ? 0 : (pianoPedal?.[i] ?? 0)),
    })
    indexes.push(i)
    touches.push(velocity)
  }
  const frames = Math.round((until - from) * rate)
  const skip = Math.round((start - from) * rate)
  if (!events.some((n) => n.at + n.duration > start - from))
    throw new ClipError('这段没有主奏，请换一个起点。')
  return { frames, skip, events, indexes, touches }
}

export type Clip = Awaited<ReturnType<typeof prepareClip>>
export function heldKey(midi: number): ReturnType<typeof plan> {
  const events = [
    {
      ...selectSample('piano', midi, 70, undefined, undefined, true),
      midi,
      at: 0.25,
      offset: 0,
      duration: 5,
    },
  ]
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [70] }
}

export function velocityKeys(midi: number, repeat?: number): ReturnType<typeof plan> {
  const touches = repeat === undefined ? [25, 45, 65, 85, 105, 122] : Array<number>(8).fill(repeat)
  const events = touches.map((velocity, i) => ({
    ...selectSample('piano', midi, velocity, undefined, undefined, true),
    midi,
    at: 0.25 + i * (repeat === undefined ? 0.9 : 0.68),
    duration: repeat === undefined ? 0.7 : 0.48,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches }
}

export function releaseKeys(midi: number): ReturnType<typeof plan> {
  const events = [0.18, 0.6, 1.9].map((duration, i) => ({
    ...selectSample('piano', midi, 70, undefined, undefined, true),
    midi,
    at: [0.25, 1.4, 3.1][i]!,
    duration,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [70, 70, 70] }
}

export function pedalKeys(midi: number): ReturnType<typeof plan> {
  const events = [0.2, 1.95, 3.7].map((at) => ({
    ...selectSample('piano', midi, 72, undefined, undefined, true),
    midi,
    at,
    duration: 0.4,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches: [72, 72, 72] }
}

export function resonanceKeys(midi: number): ReturnType<typeof plan> {
  const touches = [86, 86, 86, 86, 60]
  const events = [0.2, 1.75, 2.04, 2.33, 4.1].map((at, i) => ({
    ...selectSample('piano', midi, touches[i]!, undefined, undefined, true),
    midi,
    at,
    duration: 0.16,
    offset: 0,
  }))
  return { frames: 6 * rate, skip: 0, events, indexes: [], touches }
}

async function webReference(
  song: Song,
  interval: ReturnType<typeof plan>,
  samples: DataView | undefined,
  signal: AbortSignal,
) {
  const { frames, skip, events, indexes } = interval
  const { demo, notes, pianoPedal, instrumental, picking } = song.solo
  if (usesGrand(demo) && !instrumental && !(await prepareGrand(signal)))
    throw new ClipError('钢琴采样未就绪，请稍后重试。')
  signal.throwIfAborted()
  const context = new OfflineAudioContext(2, frames, rate)
  const player = createPlayer('piano', context)
  const surrounding = demo?.slice(Math.max(0, indexes[0]! - 3), indexes.at(-1)! + 4)
  player.beginTake(surrounding, instrumental ? undefined : samples)
  player.volume.value = 0.65
  player.setRecording(!!samples, 0.65, !!samples)
  for (const [idx, note] of events.entries()) {
    const i = indexes[idx]!
    if (demo) player.playDemo(demo, i, note.at, note.offset, 1, instrumental, !!picking)
    else {
      const held = notes[i]!.seconds - note.offset
      const pedal = pianoPedal?.[i] ?? 0
      player.play(
        note.midi,
        note.at,
        held + Math.max(0.9, pedal + 0.24),
        note.velocity,
        held,
        pedal,
      )
    }
  }
  const web = await context.startRendering()
  const reference = new Float32Array((frames - skip) * 2)
  for (let ch = 0; ch < 2; ch++) {
    const channel = web.getChannelData(ch)
    for (let i = skip; i < frames; i++) reference[(i - skip) * 2 + ch] = channel[i]!
  }
  return reference
}

// 网页对照固定使用封版播放器。其余实验每次只开一个原生渲染进程，
// 原声和候选均不继承实时演奏设置，预滚后再剪到相同的帧。
export async function prepareClip(
  song: Song,
  start: number,
  signal: AbortSignal,
  piano: Subject = 'original',
  key?: number,
  bank?: Bank,
  repeat?: number,
) {
  const api = studio()
  if (!api) throw new ClipError('请在桌面客户端中试听。')
  const testKey = piano !== 'original' && key !== undefined
  const keyUp = piano === 'keyUp'
  let interval: ReturnType<typeof plan>
  if (!testKey) interval = plan(song, start)
  else if (keyUp) interval = releaseKeys(key)
  else if (piano === 'resonance') interval = resonanceKeys(key)
  else if (isPedal(piano)) interval = pedalKeys(key)
  else if (withSamples(piano)) interval = velocityKeys(key, piano === 'rotate' ? repeat : undefined)
  else interval = heldKey(key)
  const { frames, skip, events, touches } = interval
  const samples = testKey ? undefined : await loadBacking(song, signal)
  signal.throwIfAborted()
  const cancel = () => api.cancelPreview()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const local =
      bank && withSamples(piano)
        ? layered(bank, events, touches, false, piano === 'rotate', keyUp)
        : undefined
    if (!local && withSamples(piano)) throw new ClipError('请先选择钢琴单音。')
    const native = async (version: Piano, selection?: ReturnType<typeof layered>) => {
      signal.throwIfAborted()
      const raw = await api.preview({
        frames,
        notes: selection?.notes ?? events,
        piano: version,
        recordings: selection?.recordings,
        keyUp: keyUp && !!selection,
      })
      return raw.subarray(skip * 2)
    }
    const reference =
      piano === 'original'
        ? await webReference(song, interval, samples, signal)
        : await native(
            'original',
            (piano === 'layers' || piano === 'rotate') && bank
              ? layered(bank, events, touches, piano === 'layers')
              : undefined,
          )
    const candidate = await native(withSamples(piano) ? 'original' : piano, local)
    signal.throwIfAborted()
    if (piano !== 'original' && !candidate.some((n, i) => Math.abs(n - reference[i]!) > 1e-7))
      throw new ClipError(
        keyUp
          ? '这段没有可对照的松键声，请选「松键试音」或换个起点。'
          : piano === 'rotate'
            ? '两版录音没有差异，请核对同一档的录音或更换片段。'
            : withSamples(piano)
              ? '这段使用了相同的采样，请换一个音高或选「力度试键」。'
              : testKey
                ? '这个琴键没有可对照的差异，请换个音高。'
                : '这段琴声没有可对照的差异，请试键或换个起点。',
      )
    const band = samples && accompaniment(samples, start, frames - skip)
    const values = match(reference, candidate, band)
    return {
      reference,
      candidate,
      band,
      values,
      events,
      skip,
      piano,
      coverage: local && {
        covered: local.covered,
        total: events.length,
        alternated: local.alternated,
      },
      start: testKey ? 0 : start,
      duration: (frames - skip) / rate,
    }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
