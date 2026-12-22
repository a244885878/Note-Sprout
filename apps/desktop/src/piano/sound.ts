import { frequency } from '@notesprout/music-theory'

export type Tone = 'piano' | 'box'

// 两个基础合成音色。所有声音都由本机生成，不读取采样文件。
export function createSynth(tone: Tone) {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const output = context.createGain()
  const limiter = context.createDynamicsCompressor()
  output.connect(limiter).connect(context.destination)
  const wave = (partials: number[]) =>
    context.createPeriodicWave(
      new Float32Array(partials.length + 1),
      Float32Array.of(0, ...partials),
    )
  const waves = {
    piano: wave([1, 0.32, 0.15, 0.09, 0.07, 0.025, 0.01]),
    box: wave([1, 0.07, 0.04, 0.34, 0.01, 0.04, 0.1]),
  }

  // 示范会提前排音。只切换尚未起音的声部，已经按住的音保留原来的尾音。
  const scheduled = new Map<OscillatorNode, number>()
  function changeTone(next: Tone) {
    tone = next
    const now = context.currentTime
    scheduled.forEach((start, oscillator) => {
      if (start > now) oscillator.setPeriodicWave(waves[next])
    })
  }

  function play(midi: number, start = context.currentTime, length = 3, velocity = 80) {
    const oscillator = context.createOscillator()
    const envelope = context.createGain()
    oscillator.setPeriodicWave(waves[tone])
    oscillator.frequency.value = frequency(midi)
    const release = context.createGain()
    const gain = envelope.gain
    gain.setValueAtTime(0, start)
    gain.linearRampToValueAtTime(0.32 * (velocity / 80) ** 1.5, start + 0.006)
    gain.exponentialRampToValueAtTime(0.0001, start + length)
    oscillator.connect(envelope).connect(release).connect(output)
    if (start > context.currentTime) {
      scheduled.set(oscillator, start)
      oscillator.onended = () => scheduled.delete(oscillator)
    }
    oscillator.start(start)
    oscillator.stop(start + length)
    return () => {
      const now = context.currentTime
      if (now >= start + length) return
      if (now < start) {
        scheduled.delete(oscillator)
        oscillator.stop(now)
        return
      }
      // 独立淡出，快捷点击也有起音，松键时不重置原衰减曲线。
      const end = Math.max(now, start + 0.025)
      release.gain.setTargetAtTime(0, end, 0.022)
      oscillator.stop(Math.min(start + length, end + 0.12))
    }
  }
  return { context, play, changeTone, volume: output.gain }
}
