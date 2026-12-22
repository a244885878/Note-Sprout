import { frequency } from '@notesprout/music-theory'
import { createRhythmSection } from '../band/voices'

export const toneLabels = {
  piano: '钢琴',
  box: '八音盒',
  acoustic: '民谣吉他',
  electric: '电吉他',
  violin: '小提琴',
  cello: '大提琴',
}
export type Tone = keyof typeof toneLabels

// 弦乐的起弓、持续和揉弦与拨弦的瞬态、衰减分别处理。所有音高仍以曲谱为准。
const timbres = {
  piano: { partials: [1, 0.32, 0.15, 0.09, 0.07, 0.025, 0.01], attack: 0.006, gain: 0.32 },
  box: { partials: [1, 0.07, 0.04, 0.34, 0.01, 0.04, 0.1], attack: 0.004, gain: 0.27 },
  acoustic: {
    partials: [1, 0.72, 0.33, 0.13, 0.04, 0.15, 0.14, 0.06, 0.03, 0.05],
    attack: 0.003,
    gain: 0.36,
  },
  electric: {
    partials: [1, 0.46, 0.68, 0.24, 0.32, 0.08, 0.17, 0.07, 0.14, 0.055, 0.08],
    attack: 0.009,
    gain: 0.2,
  },
  violin: {
    partials: [1, 0.61, 0.45, 0.53, 0.32, 0.18, 0.22, 0.14, 0.2, 0.16, 0.12, 0.09, 0.06],
    attack: 0.085,
    gain: 0.194,
  },
  cello: {
    partials: [0.66, 1, 0.57, 0.37, 0.22, 0.12, 0.09, 0.044, 0.03],
    attack: 0.12,
    gain: 0.225,
  },
}

export function createSynth(tone: Tone) {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const output = context.createGain()
  output.connect(context.createDynamicsCompressor()).connect(context.destination)
  const playBand = createRhythmSection(context, output)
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

  function voice(midi: number, start: number, length: number, velocity: number, manual: boolean) {
    const osc = context.createOscillator()
    const envelope = context.createGain()
    const gate = context.createGain()
    const { attack, gain } = timbres[tone]
    const sustained = tone === 'violin' || tone === 'cello' || tone === 'electric'
    const end = start + length
    const pitch = frequency(midi)
    const peak = gain * (velocity / 80) ** 1.5
    const rise = Math.min(attack, length * 0.28)
    osc.frequency.value = pitch
    osc.setPeriodicWave(wave(tone))
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(peak, start + rise)
    const nodes = [osc]
    if (sustained) {
      const vibrato = context.createOscillator()
      const depth = context.createGain()
      vibrato.frequency.value = tone === 'violin' ? 5.8 : 4.7
      depth.gain.setValueAtTime(0, start)
      depth.gain.linearRampToValueAtTime(tone === 'electric' ? 3 : 11, start + 0.38)
      vibrato.connect(depth).connect(osc.detune)
      nodes.push(vibrato)
      if (tone === 'electric') envelope.gain.exponentialRampToValueAtTime(peak * 0.14, end - 0.04)
      else envelope.gain.linearRampToValueAtTime(peak * 0.86, end - 0.04)
    }
    if (tone === 'acoustic' || tone === 'electric') {
      const body = context.createBiquadFilter()
      body.type = 'lowpass'
      body.frequency.setValueAtTime(Math.min(12000, pitch * 14), start)
      body.frequency.exponentialRampToValueAtTime(
        Math.max(pitch * 1.5, tone === 'acoustic' ? 720 : 1550),
        start + 0.21,
      )
      osc.connect(body).connect(envelope)
    } else osc.connect(envelope)
    envelope.gain.exponentialRampToValueAtTime(0.0001, end)
    envelope.connect(gate).connect(output)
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
  function play(
    midi: number,
    start: number,
    length: number,
    velocity: number,
    heldSeconds = length,
  ) {
    prune()
    function create() {
      const sustained = tone === 'violin' || tone === 'cello' || tone === 'electric'
      // 弓弦和电吉他在谱面时值结束时收音，钢琴等保留自然衰减。
      return voice(
        midi,
        start,
        sustained ? Math.max(0.1, heldSeconds + 0.03) : length,
        velocity,
        false,
      )
    }
    let release = create()
    const item = {
      start,
      replace() {
        release()
        release = create()
      },
    }
    if (start > context.currentTime) scheduled.add(item)
    return () => {
      scheduled.delete(item)
      release()
    }
  }
  function playKey(midi: number, velocity = 80) {
    const length = tone === 'violin' || tone === 'cello' ? 60 : tone === 'electric' ? 5 : 3
    return voice(midi, context.currentTime, length, velocity, true)
  }
  return { context, play, playKey, playBand, changeTone, volume: output.gain }
}
