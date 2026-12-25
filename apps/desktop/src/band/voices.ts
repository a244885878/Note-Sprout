import { frequency } from '@notesprout/music-theory'
import type { Hit } from './parts'

// 鼓皮的音高快速下滑，军鼓和踩镲用不同频段的短噪声。缓存一份噪声供所有拍子使用。
export function createRhythmSection(context: BaseAudioContext, output: AudioNode) {
  const noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.25), context.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  const bass = context.createPeriodicWave(
    new Float32Array(5),
    Float32Array.of(0, 1, 0.56, 0.22, 0.09),
  )
  const pad = context.createPeriodicWave(
    new Float32Array(6),
    Float32Array.of(0, 1, 0.27, 0.16, 0.05, 0.02),
  )
  return function playBand(hit: Hit, when: number, slotSeconds: number) {
    const { part, level, midi, slots, delay } = hit
    const start = when + delay
    const length = {
      kick: 0.22,
      snare: 0.165,
      hat: 0.064,
      bass: slots * slotSeconds,
      chord: slots * slotSeconds,
    }[part]
    const peak = level * { kick: 0.21, snare: 0.105, hat: 0.062, bass: 0.174, chord: 0.078 }[part]
    const amp = context.createGain()
    const gate = context.createGain()
    amp.connect(gate).connect(output)
    const sources: AudioScheduledSourceNode[] = []
    if (part === 'hat' || part === 'snare') {
      const source = context.createBufferSource()
      source.buffer = noise
      const filter = context.createBiquadFilter()
      filter.type = part === 'hat' ? 'highpass' : 'bandpass'
      filter.frequency.value = part === 'hat' ? 7200 : 1950
      filter.Q.value = 0.68
      source.connect(filter).connect(amp)
      sources.push(source)
    }
    if (part !== 'hat') {
      const osc = context.createOscillator()
      if (part === 'kick' || part === 'snare') {
        osc.frequency.setValueAtTime(part === 'kick' ? 142 : 204, start)
        osc.frequency.exponentialRampToValueAtTime(part === 'kick' ? 47 : 156, start + 0.07)
      } else {
        osc.setPeriodicWave(part === 'bass' ? bass : pad)
        osc.frequency.value = frequency(midi)
      }
      osc.connect(amp)
      sources.push(osc)
    }
    const attack = part === 'chord' ? 0.036 : part === 'bass' ? 0.009 : 0.002
    amp.gain.setValueAtTime(0, start)
    amp.gain.linearRampToValueAtTime(peak, start + attack)
    if (part === 'bass' || part === 'chord')
      amp.gain.exponentialRampToValueAtTime(peak * 0.42, start + length * 0.82)
    amp.gain.exponentialRampToValueAtTime(0.00001, start + length)
    for (const source of sources) {
      source.start(start)
      source.stop(start + length)
    }
    return () => {
      const now = context.currentTime
      if (now >= start + length) return
      gate.gain.setTargetAtTime(0, now, 0.009)
      for (const source of sources)
        source.stop(now < start ? now : Math.min(now + 0.06, start + length))
    }
  }
}
