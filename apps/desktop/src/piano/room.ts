// 示范和手动琴键共用短室内反射，气口不突然变成数字静音。原曲伴奏保持直通。
// 每个播放上下文只创建一次，无反馈路径。固定种子让每次试听的空间感一致。
export function phraseRoom(
  context: AudioContext,
  output: AudioNode,
  mode: 'key' | 'pedal' | 'lead' = 'key',
) {
  if (!context.createConvolver) return output
  const input = context.createGain()
  input.connect(output)
  // 单音旋律尤其容易听到某根弦被低频反射放大。减少低频染色，稍晚铺开余响。
  const lead = mode === 'lead'
  const length = mode === 'key' ? 0.16 : 0.84
  const decay = lead ? 6 : mode === 'pedal' ? 8 : 38
  const wet = lead ? 0.11 : mode === 'pedal' ? 0.16 : 0.115
  const response = context.createBuffer(
    2,
    Math.ceil(context.sampleRate * length),
    context.sampleRate,
  )
  let seed = 1729
  for (let channel = 0; channel < 2; channel++) {
    const samples = response.getChannelData(channel)
    let power = 0,
      noise = 0
    const start = Math.round(context.sampleRate * (0.016 + 0.006 * channel))
    for (let i = start; i < samples.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) | 0
      const t = (i - start) / context.sampleRate
      const sample = seed / 2147483648
      noise = lead ? 0.32 * noise + 0.68 * sample : 0.72 * noise + 0.28 * sample
      const x = noise * Math.exp(-decay * t) * (lead ? Math.min(1, t / 0.015) : 1)
      samples[i] = x
      power += x * x
    }
    const mix = wet / Math.sqrt(power)
    for (let i = start; i < samples.length; i++) samples[i] = samples[i]! * mix
  }
  const room = context.createConvolver()
  room.normalize = false
  room.buffer = response
  input.connect(room).connect(output)
  return input
}
