import { vocalExpression, type Expression } from '../library/expression'
import { phraseRoom } from './room'
import {
  hammerEnd,
  hammerGain,
  hammerHold,
  instrument,
  leadGain,
  sustainGain,
  toneCutoff,
} from './instrument'
import { frequency } from '@notesprout/music-theory'
import { createRhythmSection } from '../band/voices'
import { createLegato, type DemoTrack, type Release } from './legato'
import { timbres, type Tone } from './timbres'

export { toneLabels, type Tone } from './timbres'

export function createSynth(tone: Tone) {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const output = context.createGain()
  const compressor = context.createDynamicsCompressor()
  compressor.threshold.value = -12
  compressor.knee.value = 10
  compressor.ratio.value = 8
  compressor.attack.value = 0.003
  compressor.release.value = 0.18
  // 压缩器的预读不能拦住所有多指齐奏瞬态，最后一级只软化逼近满幅的波峰。
  const limiter = context.createWaveShaper()
  limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => {
    const x = (i - 2048) / 2048
    return Math.abs(x) <= 0.75
      ? x
      : Math.sign(x) * (0.75 + 0.2 * Math.tanh((Math.abs(x) - 0.75) / 0.2))
  })
  output.connect(compressor).connect(limiter).connect(context.destination)
  const playBand = createRhythmSection(context, output)
  const master = context.createGain()
  master.gain.value = 0.6
  master.connect(output)
  const room = phraseRoom(context, master)
  let pianoRoom: AudioNode | undefined
  let leadRoom: AudioNode | undefined
  const dampers = new Map<number, { until: number; gain: AudioParam }>()
  const vocalTracks = new WeakMap<DemoTrack, boolean>()
  const legato = createLegato(context, room)

  function voice(
    midi: number,
    start: number,
    held: number,
    velocity: number,
    options: {
      manual?: boolean
      curve?: Expression
      speed?: number
      vocal?: boolean
      pedal?: number
      pianoNote?: { seconds: number; gap: number; overlap: number; offset: number; repeat: boolean }
    } = {},
  ): Release {
    const { manual = false, curve, speed = 1, pianoNote } = options
    const { source, start: begin, unit, body } = instrument(context, tone, midi, velocity)
    const { gain, attack, decay } = timbres[tone]
    const envelope = context.createGain()
    const gate = context.createGain()
    // 分轨的人声力度来自持续元音。钢琴的锤击峰值比持续音高，给原伴奏留出余量。
    const pianoLead = tone === 'piano' && (options.vocal || vocalExpression(curve))
    const withPedal = tone === 'piano' && !!options.pedal
    const phrased = pianoLead || withPedal
    // 在连唱的元音中换键宜贴键，收声后重新开口则保留清楚的槌音。
    // 只改变触键和制音，不把歌声每一帧的抖动直接乘到钢琴采样上。
    const entry = pianoLead && curve ? Math.min(1, curve.levels[0] ?? 0) : 0
    const soft = Math.min(1, Math.max(0, (86 - velocity) / 42))
    const touch = 0.55 * soft + 0.45 * entry
    const balance = pianoLead && source.buffer ? leadGain(source.buffer) : 1
    const trim = pianoLead ? (0.66 * balance) / Math.max(1, (velocity / 84) ** 0.85) : 1
    // 人声主旋律的钢琴轻触时收暗琴槌声。其他声部仍走原来的短反射。
    if (phrased) {
      if (pianoLead) leadRoom ??= phraseRoom(context, master, 'lead')
      else pianoRoom ??= phraseRoom(context, master, 'pedal')
      const cutoff = pianoLead
        ? 650 + 4000 * (velocity / 110) ** 2.3 * (1 - 0.42 * touch)
        : 850 + 4800 * (velocity / 110) ** 2
      body.frequency.value = Math.min(body.frequency.value, Math.max(unit * 3, cutoff))
    }
    const release = pianoLead ? 0.38 : timbres[tone].release
    const peak = gain * trim * (velocity / 80) ** 1.25
    // 续播时从琴弦已振动的位置淡入，跳过琴槌。循环段内只需从延音起点播放。
    const elapsed = pianoNote && pianoNote.offset > 0.001 ? pianoNote.offset / speed : 0
    const base = frequency(midi) / unit
    // 录音进入循环前已有自然衰减，避免长音被两次衰减。
    const sustainTime = phrased && source.loop ? source.loopStart / base : 0.28
    const levelAt = (at: number) =>
      peak * Math.exp((-5 * Math.max(0, at - start + elapsed - sustainTime)) / (decay ?? 60))
    let tail = 0
    source.playbackRate.value = base
    const follow = manual && !decay && curve
    const voiced = follow && vocalExpression(curve)
    const onset = pianoLead ? 0.006 + 0.01 * touch : withPedal ? 0.009 : attack
    const rise = Math.min(elapsed ? 0.01 : onset, held * 0.3)
    envelope.gain.setValueAtTime(0, start)
    // 跟随本键的滑音和气息。超过谱面时长后回到正常持音，只有松开琴键才释放。
    if (follow) {
      const rate = source.playbackRate
      const finish = start + (curve.cents.length * curve.step) / speed
      curve.cents.forEach((cents, i) => {
        const at = start + (i * curve.step) / speed
        const value = base * 2 ** (cents / 1200)
        if (i === 0) rate.setValueAtTime(value, start)
        else rate.linearRampToValueAtTime(value, at)
        if (!voiced) return
        const level = peak * curve.levels[i]! ** 0.8
        const color = (curve.brightness?.[i] ?? 50) / 100
        const cutoff = toneCutoff(tone, true, value * unit, Math.min(1, level / gain), color)
        if (i === 0) body.frequency.setValueAtTime(cutoff, at)
        else body.frequency.linearRampToValueAtTime(cutoff, at)
        if (!i || at > start + rise)
          envelope.gain.linearRampToValueAtTime(level, Math.max(start + rise, at))
      })
      rate.linearRampToValueAtTime(base, finish + 0.06)
      if (voiced) envelope.gain.linearRampToValueAtTime(peak, finish + 0.18)
    }
    if (!voiced)
      envelope.gain.linearRampToValueAtTime(elapsed ? levelAt(start + rise) : peak, start + rise)
    function finishAt(at: number, remaining: number, rate: number) {
      // 清辅音不等于钢琴休止。短气隙内连到下一键，同音留出抬指的时间。
      const ring =
        pianoNote && pianoNote.gap < 0.32
          ? Math.min(
              0.3,
              ((pianoNote.gap + pianoNote.overlap) / rate) *
                Math.min(1, (0.32 - pianoNote.gap) / 0.14),
            )
          : 0
      const end = Math.max(
        start + rise,
        Math.min(start + (decay ?? 60) - elapsed, at + remaining + ring),
      )
      tail = end + release
      // 制音器先落一部分。下一键敲下时仍有共鸣，但旧基音必须迅速退到新音之后。
      // 同键再击要先抬指。旧音在新琴槌落下前收弱，避免同一段采样相加、
      // 抵消造成忽强忽弱。快弹时缩短抬指时间，保持每个短音的音身。
      const liftTime = pianoNote?.repeat ? Math.min(0.038, remaining * 0.2) : 0.012
      const damp =
        pianoNote && pianoNote.gap < 0.32
          ? Math.max(start + rise, at, end - Math.min(ring, pianoNote.overlap / rate) - liftTime)
          : end
      if (decay) {
        const sustain = Math.min(damp, start + sustainTime - elapsed)
        if (sustain >= start + rise && sustain >= at) envelope.gain.setValueAtTime(peak, sustain)
        if (damp > sustain) envelope.gain.exponentialRampToValueAtTime(levelAt(damp), damp)
      } else envelope.gain.setValueAtTime(peak, end)
      if (pianoLead && pianoNote) {
        const level = levelAt(damp)
        // 句尾半踏板放开，气口里只留渐弱的余音。换键时根据实际交叠时间
        // 收掉上一根弦，级进快收，协和音可以托住下一键的起音。
        const breath = Math.max(0, Math.min(1, (pianoNote.gap - 0.18) / 0.15))
        const shared = Math.min(1, Math.min(ring, pianoNote.overlap / rate) / 0.19) ** 2
        const body = 0.21 + 0.42 * breath + 0.24 * shared
        envelope.gain.exponentialRampToValueAtTime(level * body, damp + 0.053 + shared * 0.061)
        envelope.gain.exponentialRampToValueAtTime(level * 0.085, end + 0.11 + breath * 0.14)
      }
      envelope.gain.exponentialRampToValueAtTime(0.00001, tail)
    }
    finishAt(start, held, speed)
    if (manual && phrased) {
      // 再击同一琴键时旧弦的余振迅速退去。不能用全局门限截断同时按住的其他键。
      for (const [key, voice] of dampers) if (voice.until <= start) dampers.delete(key)
      const previous = dampers.get(midi)
      if (previous) {
        previous.gain.setTargetAtTime(0, start, 0.004)
        dampers.delete(midi)
      }
    }
    envelope.connect(gate).connect(pianoLead ? leadRoom! : withPedal ? pianoRoom! : room)
    const nodes: AudioScheduledSourceNode[] = [source]
    const hammerLevel = phrased && !elapsed && source.buffer ? hammerGain(source.buffer) : 1
    const support =
      phrased && source.loop && source.buffer ? sustainGain(source.buffer, source.loopStart) : 1
    if (tone === 'vibraphone') {
      const rotor = context.createOscillator()
      const depth = context.createGain()
      rotor.frequency.value = 5.2
      depth.gain.value = 0.14
      // 调制独立增益，不能在包络衰减后重新打开声音。
      const resonance = context.createGain()
      resonance.gain.value = 0.86
      rotor.connect(depth).connect(resonance.gain)
      body.connect(resonance).connect(envelope)
      nodes.push(rotor)
    } else if (hammerLevel < 1 || support > 1) {
      // 只减轻过响的槌头，再平滑回到原来的力度。独立于制音踏板，
      // 极短按键提前抬起、暂停或换速时不会因后续的回升重新发声。
      const hammer = context.createGain()
      const lift = 0.18 / base
      // 高音弦在前 300 毫秒已明显衰减，踏板托音要赶在这里，不能等到循环点。
      const supportAt = withPedal && unit > 650 ? Math.min(sustainTime, 0.3 / base) : sustainTime
      const portion = Math.max(0, Math.min(1, (elapsed - lift) / (supportAt - lift)))
      hammer.gain.value = elapsed ? support ** portion : hammerLevel
      if (!elapsed) {
        hammer.gain.setValueAtTime(hammerLevel, start + hammerHold / base)
        hammer.gain.linearRampToValueAtTime(1, start + hammerEnd / base)
      }
      if (support > 1 && elapsed < supportAt) {
        hammer.gain.setValueAtTime(support ** portion, start + Math.max(0, lift - elapsed))
        hammer.gain.exponentialRampToValueAtTime(support, start + supportAt - elapsed)
      }
      body.connect(hammer).connect(envelope)
    } else body.connect(envelope)
    nodes.forEach((node) => {
      if (node === source) {
        const skip = elapsed ? Math.min(source.loopStart, Math.max(0.045, elapsed * base)) : 0
        begin(start, voiced && tone === 'saxophone' ? 0.055 : skip)
      } else node.start(start)
      node.stop(tail)
    })
    const lift: Release = () => {
      const now = context.currentTime
      if (now >= tail) return
      const fade = manual ? Math.max(now, start + Math.max(attack, 0.025)) : now
      const seconds =
        manual && !voiced ? release + (withPedal ? Math.min(0.5, options.pedal!) : 0) : 0.045
      gate.gain.setTargetAtTime(0, fade, seconds / 6)
      if (manual && phrased) dampers.set(midi, { until: fade + seconds, gain: gate.gain })
      nodes.forEach((node) => node.stop(now < start ? now : Math.min(tail, fade + seconds)))
    }
    if (pianoNote) {
      // 变速只重排制音时刻，沿用同一采样和原来的自然衰减斜率。
      lift.retime = (at, offset, rate) => {
        if (at >= tail) return
        envelope.gain.cancelScheduledValues(Math.max(start + rise, at) + 1e-6)
        finishAt(at, (pianoNote.seconds - offset) / rate, rate)
        source.stop(tail)
      }
    }
    return lift
  }

  // 仅重建尚未起音的预排声部，已按住的琴键和乐队保留原音色。
  const scheduled = new Set<{ start: number; replace: () => void }>()
  function prune() {
    scheduled.forEach((item) => {
      if (item.start <= context.currentTime) scheduled.delete(item)
    })
  }
  function changeTone(next: Tone) {
    if (next === tone) return
    tone = next
    prune()
    scheduled.forEach((item) => item.replace())
  }
  function schedule(start: number, create: () => Release): Release {
    prune()
    let release = create()
    const item = {
      start,
      replace() {
        release()
        release = create()
        cancel.retime = release.retime
      },
    }
    if (start > context.currentTime) scheduled.add(item)
    const cancel: Release = () => {
      scheduled.delete(item)
      release()
    }
    cancel.retime = release.retime
    return cancel
  }

  function play(
    midi: number,
    start: number,
    length: number,
    velocity: number,
    heldSeconds = length,
    pedal?: number,
  ) {
    return schedule(start, () => {
      const ringing = timbres[tone].decay && tone !== 'bass'
      const tail = tone === 'piano' && pedal ? pedal : tone === 'acoustic' ? 0.56 : 0.34
      const held = ringing ? Math.min(length, heldSeconds + tail) : heldSeconds
      return voice(midi, start, held, velocity, { pedal })
    })
  }

  function playDemo(track: DemoTrack, index: number, start: number, offset = 0, speed = 1) {
    return schedule(start, () => {
      if (!timbres[tone].decay) return legato(tone, track, index, start, offset, speed)
      const note = track[index]!
      const held = (note.seconds - offset) / speed
      if (tone === 'piano' && !vocalTracks.has(track))
        vocalTracks.set(
          track,
          track.some((n) => vocalExpression(n.expression)),
        )
      if (tone === 'piano' && vocalTracks.get(track)) {
        const next = track[index + 1]
        const gap = next ? Math.max(0, next.start - note.start - note.seconds) : Infinity
        // 句内保持琴弦共鸣。同键不重复叠加全音量的尾音，级进只短接，
        // 协和音程可以多留半拍，遇到下一次换键或换气提前收尾。
        const interval = next ? Math.abs(next.midi - note.midi) % 12 : 0
        const resonance = [0, 3, 4, 5, 7, 8, 9].includes(interval)
          ? 0.21
          : interval === 2
            ? 0.078
            : 0.035
        const overlap =
          !next || next.midi === note.midi ? 0 : Math.min(next.seconds * 0.76, resonance)
        return voice(note.midi, start, held, note.velocity, {
          vocal: true,
          curve: note.expression,
          speed,
          pianoNote: {
            seconds: note.seconds,
            gap,
            offset,
            overlap,
            repeat: next?.midi === note.midi,
          },
        })
      }
      const strength = note.velocity * (1 - offset / note.seconds)
      return voice(note.midi, start, held + 0.07, strength)
    })
  }

  function playKey(
    midi: number,
    velocity = 80,
    curve?: Expression,
    speed = 1,
    vocal = false,
    pedal?: number,
  ) {
    return voice(midi, context.currentTime, 60, velocity, {
      manual: true,
      curve,
      speed,
      vocal,
      pedal,
    })
  }
  return { context, play, playDemo, playKey, playBand, changeTone, volume: output.gain }
}
