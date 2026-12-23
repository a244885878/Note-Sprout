// 示范和手动琴键共用短室内反射，气口不突然变成数字静音。原曲伴奏保持直通。
// 每个播放上下文只创建一次，无反馈路径。固定种子让每次试听的空间感一致。
export function phraseRoom(context: AudioContext, output: AudioNode, piano = false) {
  if (!context.createConvolver) return output
  const input = context.createGain()
  input.connect(output)
  const length = piano ? 0.84 : 0.16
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
      noise = 0.72 * noise + 0.28 * (seed / 2147483648)
      const x = noise * Math.exp((-(piano ? 8 : 38) * (i - start)) / context.sampleRate)
      samples[i] = x
      power += x * x
    }
    const mix = (piano ? 0.16 : 0.115) / Math.sqrt(power)
    for (let i = start; i < samples.length; i++) samples[i] = samples[i]! * mix
  }
  const room = context.createConvolver()
  room.normalize = false
  room.buffer = response
  input.connect(room).connect(output)
  return input
}
