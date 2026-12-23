import type { Expression } from '../library/expression'
import { phraseRoom } from './room'
import { instrument, toneCutoff } from './instrument'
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
      pianoNote?: { seconds: number; gap: number; overlap: number; offset: number }
    } = {},
  ): Release {
    const { manual = false, curve, speed = 1, pianoNote } = options
    const { source, start: begin, unit, body } = instrument(context, tone, midi, velocity)
    const { gain, attack, decay } = timbres[tone]
    const envelope = context.createGain()
    const gate = context.createGain()
    // 分轨的人声力度来自持续元音。钢琴的锤击峰值比持续音高，给原伴奏留出余量。
    const pianoLead = tone === 'piano' && (options.vocal || curve?.step === 0.01)
    const trim = pianoLead ? 0.52 / Math.max(1, (velocity / 84) ** 0.65) : 1
    // 人声主旋律的钢琴轻触时收暗琴槌声。其他声部仍走原来的短反射。
    if (pianoLead) {
      pianoRoom ??= phraseRoom(context, master, true)
      body.frequency.value = Math.min(
        body.frequency.value,
        Math.max(unit * 3, 850 + 4800 * (velocity / 110) ** 2),
      )
    }
    const release = pianoLead ? 0.3 : timbres[tone].release
    const peak = gain * trim * (velocity / 80) ** 1.25
    // 续播时从琴弦已振动的位置淡入，跳过琴槌。循环段内只需从延音起点播放。
    const elapsed = pianoNote && pianoNote.offset > 0.001 ? pianoNote.offset / speed : 0
    const base = frequency(midi) / unit
    // 录音进入循环前已有自然衰减，避免长音被两次衰减。
    const sustainTime = pianoLead && source.loop ? source.loopStart / base : 0.28
    const levelAt = (at: number) =>
      peak * Math.exp((-5 * Math.max(0, at - start + elapsed - sustainTime)) / (decay ?? 60))
    let tail = 0
    source.playbackRate.value = base
    const follow = manual && !decay && curve
    const voiced = follow && curve.step === 0.01
    const rise = Math.min(elapsed ? 0.01 : pianoLead ? 0.006 : attack, held * 0.3)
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
        pianoNote && pianoNote.gap <= 0.18
          ? Math.max(-remaining * 0.24, Math.min(0.24, (pianoNote.gap + pianoNote.overlap) / rate))
          : 0
      const end = Math.max(
        start + rise,
        Math.min(start + (decay ?? 60) - elapsed, at + remaining + ring),
      )
      tail = end + release
      if (decay) {
        const sustain = Math.min(end, start + sustainTime - elapsed)
        if (sustain >= start + rise && sustain >= at) envelope.gain.setValueAtTime(peak, sustain)
        if (end > sustain) envelope.gain.exponentialRampToValueAtTime(levelAt(end), end)
      } else envelope.gain.setValueAtTime(peak, end)
      if (pianoLead) envelope.gain.exponentialRampToValueAtTime(levelAt(end) * 0.19, end + 0.085)
      envelope.gain.exponentialRampToValueAtTime(0.00001, tail)
    }
    finishAt(start, held, speed)
    envelope.connect(gate).connect(pianoLead ? pianoRoom! : room)
    const nodes: AudioScheduledSourceNode[] = [source]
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
      const seconds = manual && !voiced ? release : 0.045
      gate.gain.setTargetAtTime(0, fade, seconds / 6)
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
  ) {
    return schedule(start, () => {
      const ringing = timbres[tone].decay && tone !== 'bass'
      const held = ringing
        ? Math.min(length, heldSeconds + (tone === 'acoustic' ? 0.56 : 0.34))
        : heldSeconds
      return voice(midi, start, held, velocity)
    })
  }

  function playDemo(track: DemoTrack, index: number, start: number, offset = 0, speed = 1) {
    return schedule(start, () => {
      if (!timbres[tone].decay) return legato(tone, track, index, start, offset, speed)
      const note = track[index]!
      const held = (note.seconds - offset) / speed
      if (tone === 'piano' && note.expression?.step === 0.01) {
        const next = track[index + 1]
        const gap = next ? Math.max(0, next.start - note.start - note.seconds) : Infinity
        // 同键先抬指，半音和全音只短接，协和音程可稍多留琴弦共鸣。
        const interval = next ? Math.abs(next.midi - note.midi) % 12 : 0
        const overlap =
          !next || next.midi === note.midi
            ? -0.04
            : Math.min(
                next.seconds * 0.42,
                [0, 3, 4, 5, 7, 8, 9].includes(interval) ? 0.072 : interval === 2 ? 0.012 : 0,
              )
        return voice(note.midi, start, held, note.velocity, {
          curve: note.expression,
          speed,
          pianoNote: { seconds: note.seconds, gap, offset, overlap },
        })
      }
      const strength = note.velocity * (1 - offset / note.seconds)
      return voice(note.midi, start, held + 0.07, strength)
    })
  }

  function playKey(midi: number, velocity = 80, curve?: Expression, speed = 1, vocal = false) {
    return voice(midi, context.currentTime, 60, velocity, { manual: true, curve, speed, vocal })
  }
  return { context, play, playDemo, playKey, playBand, changeTone, volume: output.gain }
}
