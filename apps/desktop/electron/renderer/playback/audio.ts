import {
  demoBackingGain,
  struckTones,
  sustainedTones,
  type Studio,
  type Strike,
} from '../../host/bridge'
import { backingLevel, leadTarget, prepareMix } from './demoMix'
import { vocalTiming } from '../phrase/vocalTiming'
import { leadTouch, struckContour } from '../phrase/lead'
import type { createSynth, Tone } from '../../../src/piano/sound/sound'
import type { Release } from '../../../src/piano/demo/legato'
import type { DemoEvent } from '../../../src/library/score/phrasing'
import type { Expression } from '../../../src/library/score/expression'
import { pitchDelay } from '../../../src/band/recording/recordingPitch'
import { prepareMedia, alignMedia, stopMedia } from '../media/route'
import { recordedBand } from '../../../src/band/recording/recorded'
import { accompanimentNote } from '../singing/arrangement/arrange'
import { playedTail } from '../piano/pedalling'
import { phrasedTouch, selectedShape, shapedVelocity } from './performance'
import { timbres } from '../../../src/piano/tones/timbres'

type WebEngine = ReturnType<typeof createSynth>
// 保留演奏室的曲谱、指法、等待判定及预排规则。设备时钟、发声和收音由原生核心处理。
export type NativeEngine = Pick<
  WebEngine,
  'play' | 'playDemo' | 'playKey' | 'playBand' | 'releasePedal' | 'changeTone' | 'setRecording'
> & {
  context: Pick<AudioContext, 'state' | 'resume' | 'close' | 'currentTime'>
  volume: { value: number; setTargetAtTime(value: number): void }
  prepareDemo(track: DemoEvent[], speed: number): DemoEvent[]
  beginTake(): void
  nativeBand: (
    player: HTMLAudioElement,
    eighth: number,
    samples?: DataView,
    vocalDemo?: boolean,
  ) => ReturnType<typeof recordedBand>
}

export function studio() {
  if (import.meta.env.MODE !== 'desktop') return
  return (window as Window & { noteSprout?: Studio }).noteSprout
}

// 常速双声道 PCM 直接和主奏在同一回调混音。移调、保调变速或其他格式沿用
// 现有媒体处理器，每次换路先停止另一条路径；定位仍由原生时钟驱动。
function band(
  api: Studio,
  player: HTMLAudioElement,
  eighth: number,
  samples: DataView | undefined,
  context: () => AudioContext,
  vocalDemo: boolean,
): ReturnType<typeof recordedBand> {
  const graph = context()
  const media = recordedBand(player, eighth, graph)
  let routed = false
  let nativeAfter = 0
  let pitch = 0,
    first = 0,
    playing = false,
    end = 0
  const cancel = () => {
    if (playing) api.send({ type: 'stopBacking' })
    playing = false
    if (routed) {
      stopMedia(player)
      // 给监听通路的 5 毫秒淡出留一个设备块，切回原速时跳到同一个分轨位置。
      nativeAfter = api.time() + 0.008
    }
    routed = false
    media.cancel()
  }
  return {
    cancel,
    reset(slot = 0) {
      cancel()
      first = slot
      media.reset(slot)
    },
    schedule(now, slot, seconds, until) {
      if (slot < first) return
      if (!samples || pitch || Math.abs(eighth / seconds - 1) > 1e-6) {
        if (playing) cancel()
        prepareMedia(player, graph, api)
        if (!routed)
          alignMedia(player, now - api.time() - pitchDelay(player), vocalDemo ? demoBackingGain : 1)
        routed = true
        media.schedule(now, slot, seconds, until)
        return
      }
      const from = slot * eighth
      const limit = Math.min(samples.byteLength / 4 / 22050, (until ?? Infinity) * eighth)
      if (from >= limit || (playing && end === limit)) return
      if (!playing) cancel()
      const skip = Math.max(0, nativeAfter - now)
      if (from + skip >= limit) return
      api.send({ type: 'backing', at: now + skip, from: from + skip, until: limit, vocalDemo })
      playing = true
      end = limit
    },
    setPitch(value) {
      if (pitch !== value) cancel()
      pitch = value
      if (value) prepareMedia(player, graph, api)
      media.setPitch(value)
    },
    setSpeed(speed) {
      cancel()
      media.setSpeed(speed)
    },
    preparing: media.preparing,
    startDelay: media.startDelay,
    switchBand(enabled) {
      if (!enabled) cancel()
    },
  }
}

// 实时演奏和对照渲染共用采样分区、力度与平衡补偿。
export function selectSample(
  tone: Tone,
  midi: number,
  velocity: number,
  curve?: Expression,
  preset?: string,
  grand = false,
) {
  const sample =
    !preset &&
    tone === 'piano' &&
    (grand || curve?.backingDb !== undefined) &&
    midi >= 39 &&
    midi <= 83
      ? velocity < 57
        ? 'gentle'
        : velocity < 78
          ? 'normal'
          : 'firm'
      : (preset ?? tone)
  const accent = tone === 'piano' ? (curve?.pianoAccentDb ?? 0) + (curve?.pianoBalanceDb ?? 0) : 0
  const scaled = velocity * (preset ? 1 : timbres[tone].gain / 1.35) * 10 ** (accent / 26)
  return { tone: sample, velocity: Math.min(127, scaled) }
}

// 演奏室与独立六弦面板共享一个输出设备，声部编号在同一页面内唯一。
let seq = 0
export function scheduleProbe(api: Studio, note: Omit<Strike, 'manual' | 'id'>) {
  api.send({ type: 'strike', note: { ...note, id: ++seq, manual: false } })
}
export function createNative(api: Studio, tone: Tone): NativeEngine {
  let level = 0.65
  let media: AudioContext | undefined
  let cached: DataView | undefined
  let balanceDemo = false
  let mix: ReturnType<typeof prepareMix>
  const scheduled = new Map<number, { start: number; replace: () => void }>()
  const time = () => api.time()
  const context = {
    get currentTime() {
      return time()
    },
    get state() {
      return media?.state ?? ('running' as const)
    },
    async resume() {
      await media?.resume()
    },
    async close() {
      api.send({ type: 'silence' })
      if (cached) api.load(new Uint8Array())
      await media?.close()
    },
  }
  function gain(value: number) {
    level = value
    api.send({ type: 'gain', value })
  }
  function prune() {
    const now = time()
    for (const [key, item] of scheduled) if (item.start <= now) scheduled.delete(key)
  }
  function voice(
    midi: number,
    at: number,
    duration: number,
    velocity: number,
    manual = false,
    offset = 0,
    curve?: Expression,
    preset?: string,
    grand = false,
    written?: number,
    dynamics?: { gain: number; lift: number; speed: number; tail?: number },
    backingDb?: number,
    plan?: ReturnType<typeof leadTouch>,
  ): Release {
    let id = 0
    let lift = 0,
      tail: number | undefined
    const submit = () => {
      tail = tone === 'piano' ? dynamics?.tail : undefined
      lift = tone === 'piano' && dynamics ? dynamics.lift : 0
      const length = duration + (dynamics ? lift / dynamics.speed : 0)
      // 暂停后落在提前松键的空白内，不重新触发一次过短的琴声。
      if (length < 0.001 && lift < 0) {
        id = 0
        return
      }
      const note: Strike = {
        id: ++seq,
        ...selectSample(tone, midi, velocity, curve, preset, grand),
        touch: tone === 'piano' && !preset ? Math.max(0, Math.min(127, velocity)) : undefined,
        midi,
        at,
        duration: Math.max(0.001, length),
        offset,
        manual,
        ...(preset ? { accompaniment: true } : {}),
        ...(tail ? { tail: playedTail(tail, dynamics!.speed) } : {}),
      }
      if (dynamics?.gain && tone === 'piano')
        note.velocity = shapedVelocity(note.velocity, dynamics.gain)
      if (backingDb !== undefined) {
        const touch = (note.velocity * 1.35) / timbres[tone].gain
        note.leadRms = leadTarget(backingDb, touch)
        if (plan && (struckTones.has(tone) || sustainedTones.has(tone))) {
          // offset 是原谱秒数；采样实际振动时间与剩余时长一样随演奏速度换算。
          note.offset = offset / plan.speed
          if (struckTones.has(tone)) note.contour = struckContour(tone, plan)
          else note.line = plan.line(tone)
          note.leadRms = Math.min(0.18, (plan.target ?? note.leadRms) * plan.gain)
        }
      }
      id = note.id
      api.send({ type: 'strike', note })
    }
    submit()
    if (!id) return () => {}
    const key = id
    const release: Release = () => {
      scheduled.delete(key)
      if (id) api.send({ type: 'release', id })
    }
    if (written !== undefined)
      release.retime = (now, from, rate) =>
        id &&
        api.send({
          type: 'retime',
          id,
          ...(tail ? { tail: playedTail(tail, rate) } : {}),
          end: now + Math.max(0, written + lift - from) / rate,
        })
    if (!manual && !preset) {
      prune()
      if (at > time())
        scheduled.set(key, {
          start: at,
          replace() {
            if (id) api.send({ type: 'release', id })
            submit()
          },
        })
    }
    return release
  }
  return {
    context,
    volume: {
      get value() {
        return level
      },
      set value(v) {
        gain(v)
      },
      setTargetAtTime: gain,
    },
    setRecording() {
      /* 两个声部在原生混音后统一限幅。 */
    },
    releasePedal() {
      api.send({ type: 'pedal', down: false })
    },
    changeTone(next) {
      if (tone === next) return
      tone = next
      prune()
      for (const item of scheduled.values()) item.replace()
    },
    prepareDemo(track, speed) {
      mix = undefined
      if (!balanceDemo || selectedShape(track)) return track
      const played = vocalTiming(track, tone, speed)
      mix = prepareMix(played, cached)
      return played
    },
    beginTake() {
      balanceDemo = false
      mix = undefined
      prune()
      api.send({ type: 'beginTake' })
    },
    nativeBand(player, eighth, samples, vocalDemo = false) {
      balanceDemo = vocalDemo
      mix = undefined
      if (cached !== samples) {
        api.load(
          samples
            ? new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
            : new Uint8Array(),
        )
        cached = samples
      }
      return band(
        api,
        player,
        eighth,
        samples,
        () => (media ??= new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })),
        vocalDemo,
      )
    },
    play(midi, at, length, velocity, held = length, pedal = 0) {
      return voice(midi, at, Math.min(length, held + pedal), velocity)
    },
    playDemo(track, index, at, offset = 0, speed = 1) {
      const n = track[index]!
      const shape = selectedShape(track)
      const head = balanceDemo ? backingLevel(n, cached) : undefined
      const boost = mix?.track === track ? mix.boost[index] : 0
      return voice(
        n.midi,
        at,
        (n.seconds - offset) / speed,
        n.velocity,
        false,
        offset,
        n.expression,
        undefined,
        false,
        n.seconds,
        shape ? { ...phrasedTouch(shape, index), speed } : undefined,
        head,
        head !== undefined && !shape
          ? leadTouch(track, index, head, speed, cached, boost)
          : undefined,
      )
    },
    playKey(midi, velocity = 80, curve, _speed, _lead, guide) {
      return voice(
        midi,
        0,
        60,
        velocity,
        true,
        0,
        curve,
        undefined,
        !!guide && 'fixedGrand' in guide,
      )
    },
    playBand(hit, at, seconds) {
      const note = accompanimentNote(hit, at, seconds)
      return voice(
        note.midi,
        note.at,
        note.duration,
        note.velocity,
        false,
        note.offset,
        undefined,
        note.tone,
      )
    },
  }
}
