// 示范和手动琴键共用短室内反射，气口不突然变成数字静音。原曲伴奏保持直通。
// 每个播放上下文只创建一次，无反馈路径。固定种子让每次试听的空间感一致。
export function phraseRoom(
  context: BaseAudioContext,
  output: AudioNode,
  mode: 'key' | 'pedal' | 'lead' | 'vocal' = 'key',
) {
  if (!context.createConvolver) return output
  const input = context.createGain()
  input.connect(output)
  // 单音旋律尤其容易听到某根弦被低频反射放大。减少低频染色，稍晚铺开余响。
  const lead = mode === 'lead' || mode === 'vocal'
  const piano = mode !== 'key'
  const length = piano ? 0.84 : 0.16
  const decay = lead ? 6 : piano ? 5.2 : 38
  const wet = mode === 'vocal' ? 0.295 : lead ? 0.19 : piano ? 0.28 : 0.115
  // 钢琴主奏和弹唱的反射固定在同一时间轴。不同声卡上，同一个音不会恰好
  // 遇到另一组反射峰谷。只有反射用这个网格，琴声本身保持原采样率。
  const rate = piano ? 16000 : context.sampleRate
  const frames = Math.ceil(rate * length)
  const lowCut = mode === 'vocal' ? 500 : lead ? 660 : 600
  const alpha = 1 - Math.exp((-2 * Math.PI * lowCut) / rate)
  const response = context.createBuffer(
    2,
    Math.ceil(context.sampleRate * length),
    context.sampleRate,
  )
  let seed = 1729
  for (let channel = 0; channel < 2; channel++) {
    const samples = response.getChannelData(channel)
    let power = 0,
      noise = 0,
      low = 0
    const start = Math.round(rate * (0.016 + 0.006 * channel))
    for (let i = start; i < frames; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) | 0
      const t = (i - start) / rate
      const sample = seed / 2147483648
      noise = piano ? 0.32 * noise + 0.68 * sample : 0.72 * noise + 0.28 * sample
      const x = noise * Math.exp(-decay * t) * (piano ? Math.min(1, t / 0.047) : 1)
      power += x * x
      if (!piano) {
        samples[i] = x
        continue
      }
      // 一阶高通只削弱低频反射，按到达时间分摊到相邻采样点。
      low += alpha * (x - low)
      const value = (x - low) / (1 - 0.5 * alpha)
      const position = (i * context.sampleRate) / rate
      const index = Math.floor(position)
      const fraction = position - index
      samples[index] = samples[index]! + value * (1 - fraction)
      if (index + 1 < samples.length) samples[index + 1] = samples[index + 1]! + value * fraction
    }
    const mix = wet / Math.sqrt(power)
    for (let i = piano ? 0 : start; i < samples.length; i++) samples[i] = samples[i]! * mix
  }
  const room = context.createConvolver()
  room.normalize = false
  room.buffer = response
  input.connect(room).connect(output)
  return input
}
