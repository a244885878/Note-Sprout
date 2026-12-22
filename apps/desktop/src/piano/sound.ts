import { instrument } from './instrument'
import { frequency } from '@notesprout/music-theory'
import { createRhythmSection } from '../band/voices'
import { createLegato, type DemoTrack, type Release } from './legato'
import { timbres, type Tone } from './timbres'

export { toneLabels, type Tone } from './timbres'

export function createSynth(tone: Tone) {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const output = context.createGain()
  output.connect(context.createDynamicsCompressor()).connect(context.destination)
  const playBand = createRhythmSection(context, output)
  const legato = createLegato(context, output)
  const waves = new Map<Tone, PeriodicWave>()
  function wave(type: Tone) {
    let cached = waves.get(type)
    if (!cached) {
      const { partials } = timbres[type]
      cached = context.createPeriodicWave(
        new Float32Array(partials.length + 1),
        Float32Array.of(0, ...partials),
      )
      waves.set(type, cached)
    }
    return cached
  }

  function voice(
    midi: number,
    start: number,
    length: number,
    velocity: number,
    manual: boolean,
    ring?: number,
  ) {
    const { source: osc, hz, unit } = instrument(context, tone, wave(tone))
    const envelope = context.createGain()
    const gate = context.createGain()
    const { attack, gain, sustain, duration, vibrato, brightness, strike } = timbres[tone]
    const end = start + length
    const pitch = frequency(midi)
    const peak = gain * (velocity / 80) ** 1.5
    const rise = Math.min(attack, length * 0.28)
    hz.value = pitch / unit
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(peak, start + rise)
    const nodes = [osc]
    if (sustain) {
      const level = peak * sustain
      if (duration) envelope.gain.exponentialRampToValueAtTime(level, end - 0.04)
      else envelope.gain.linearRampToValueAtTime(level, end - 0.04)
    }
    if (vibrato) {
      const motion = context.createOscillator()
      const depth = context.createGain()
      motion.frequency.value = vibrato[0]
      depth.gain.setValueAtTime(0, start)
      depth.gain.linearRampToValueAtTime(vibrato[1], start + 0.38)
      motion.connect(depth).connect(osc.detune)
      nodes.push(motion)
    }
    if (brightness) {
      const [from, to, floor, seconds] = brightness
      const body = context.createBiquadFilter()
      body.type = 'lowpass'
      body.frequency.setValueAtTime(Math.min(12000, pitch * from), start)
      body.frequency.exponentialRampToValueAtTime(
        Math.min(12000, Math.max(pitch * to, floor)),
        start + seconds,
      )
      osc.connect(body).connect(envelope)
    } else osc.connect(envelope)
    // 高频敲击分量仅短暂响起。跳过超出可用频带的泛音，避免高音区出现混叠。
    if (strike && pitch * strike[0] < Math.min(12500, context.sampleRate / 2)) {
      const overtone = context.createOscillator()
      const tap = context.createGain()
      overtone.frequency.value = pitch * strike[0]
      tap.gain.setValueAtTime(strike[1], start)
      tap.gain.exponentialRampToValueAtTime(0.0001, start + strike[2])
      overtone.connect(tap).connect(envelope)
      nodes.push(overtone)
    }
    // 分轨曲谱的键盘和拨弦音先自然衰减，松键后再收尾，避免短音过早消失。
    if (ring && !sustain && length > ring) {
      const decay = Math.max(0.08, 0.65 * Math.exp(-1.8 * ring))
      envelope.gain.exponentialRampToValueAtTime(peak * decay, start + ring)
    }
    envelope.gain.exponentialRampToValueAtTime(0.0001, end)
    if (tone === 'vibraphone') {
      // 颤音琴的共鸣管开合调制音量，音高不变。
      const rotor = context.createOscillator()
      const depth = context.createGain()
      const resonance = context.createGain()
      rotor.frequency.value = 5.2
      depth.gain.value = 0.21
      resonance.gain.value = 0.79
      rotor.connect(depth).connect(resonance.gain)
      envelope.connect(resonance).connect(gate)
      nodes.push(rotor)
    } else envelope.connect(gate)
    gate.connect(output)
    nodes.forEach((source) => {
      source.start(start)
      source.stop(end)
    })
    return () => {
      const now = context.currentTime
      if (now >= end) return
      const fade = Math.max(now, start + Math.max(0.025, manual ? rise : 0))
      gate.gain.setTargetAtTime(0, fade, 0.022)
      nodes.forEach((source) => source.stop(now < start ? now : Math.min(end, fade + 0.12)))
    }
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
      const { sustain, duration } = timbres[tone]
      // 管乐、弓弦等跟随谱面收音，敲击和拨弦保留自然余音。
      const seconds = sustain
        ? Math.max(0.1, heldSeconds + 0.03)
        : Math.min(duration ?? length, length)
      return voice(midi, start, seconds, velocity, false)
    })
  }

  function playDemo(track: DemoTrack, index: number, start: number, offset = 0, speed = 1) {
    return schedule(start, () => {
      const { sustain, duration } = timbres[tone]
      if (sustain && !duration) return legato(tone, wave(tone), track, index, start, offset, speed)
      const note = track[index]!
      const held = (note.seconds - offset) / speed
      const strength = note.velocity * (1 - offset / note.seconds)
      const length = Math.min(duration ?? Infinity, held + (sustain ? 0.06 : 0.26))
      return voice(note.midi, start, length, strength, false, held)
    })
  }

  function playKey(midi: number, velocity = 80) {
    const { duration, sustain } = timbres[tone]
    const length = duration ?? (sustain ? 60 : 3)
    return voice(midi, context.currentTime, length, velocity, true)
  }
  return { context, play, playDemo, playKey, playBand, changeTone, volume: output.gain }
}
