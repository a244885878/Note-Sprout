import type { WholeClip } from './whole'
import type { Song } from '../../../../src/library/catalog/catalog'
import { originalFile } from '../../../../src/collection/store/cache'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { prepareGrand, usesGrand } from '../../../../src/piano/sound/grand'
import { createPlayer } from '../../../../src/piano/sound/sound'
import {
  plan,
  heldKey,
  velocityKeys,
  releaseKeys,
  pedalKeys,
  resonanceKeys,
} from '../listening/plan'
import type { Piano } from '../../../host/piano'
import { phraseSummary, interpret, type Shape } from '../../playback/performance'
import { studio } from '../../playback/audio'
import { isPerformance, isPedal, withSamples, type Subject } from '../listening/subjects'
import { layered, type Bank } from '../../samples/bank'
import { accompaniment, ClipError, match, rate } from '../listening/levels'

export async function loadBacking(song: Song, signal: AbortSignal) {
  if (!song.backing || !song.localId) return
  const wav = await originalFile('backing:' + song.localId)
  signal.throwIfAborted()
  const samples = wav && (await readBacking(wav))
  if (!samples) throw new ClipError('这首曲子的伴奏无法用于对照，请重新导入音芽伴奏 WAV。')
  return samples
}

export type ShortClip = Awaited<ReturnType<typeof prepareClip>>
export type Clip = ShortClip | WholeClip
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
  shape?: Shape,
) {
  const api = studio()
  if (!api) throw new ClipError('请在桌面客户端中试听。')
  const testKey = piano !== 'original' && !isPerformance(piano) && key !== undefined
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
    if (isPerformance(piano) && shape?.mode !== piano) throw new ClipError('请重新准备乐句。')
    const local =
      bank && withSamples(piano)
        ? layered(bank, events, touches, false, piano === 'rotate', keyUp)
        : undefined
    if (!local && withSamples(piano)) throw new ClipError('请先选择钢琴单音。')
    const native = async (
      version: Piano,
      selection?: ReturnType<typeof layered>,
      notes = events,
    ) => {
      signal.throwIfAborted()
      const raw = await api.preview({
        frames,
        notes: selection?.notes ?? notes,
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
    const candidate = await native(
      withSamples(piano) || isPerformance(piano) ? 'original' : piano,
      local,
      shape ? interpret(shape, events, interval.indexes) : events,
    )
    signal.throwIfAborted()
    if (piano !== 'original' && !candidate.some((n, i) => Math.abs(n - reference[i]!) > 1e-7))
      throw new ClipError(
        shape
          ? '这段没有适合调整的乐句，请换一个起点。'
          : keyUp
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
      shape,
      detail:
        shape &&
        phraseSummary(
          shape,
          interval.indexes.filter((_, i) => events[i]!.at >= skip / rate),
        ),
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
