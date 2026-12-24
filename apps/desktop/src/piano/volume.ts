// 录音和琴键走不同的浏览器输出，合在一起时要预留瞬态与重采样余量。
// 只收缓合奏时默认值以上的总音量曲线。两路等比例，既不压缩录音也不重复混音。
export function performanceVolume(value: number, recording: boolean) {
  if (!recording || value <= 65) return value
  const extra = value - 65
  return 65 + extra / (1 + extra / 9)
}

function softLimit(start: number, margin: number, trimDb: number) {
  const trim = 10 ** (trimDb / 20)
  return Float32Array.from({ length: 4097 }, (_, i) => {
    const x = ((i - 2048) / 2048) * trim
    return Math.abs(x) <= start
      ? x
      : Math.sign(x) * (start + margin * Math.tanh((Math.abs(x) - start) / margin))
  })
}

const solo = softLimit(0.75, 0.2, 0)
// 分轨伴奏独立播放，重采样后峰值可能超过文件里的最大采样值。
// 给约 1.1 × 0.722 的伴奏留空间。先让压缩器收住琴槌，再抵消自动增益，
// 避免直接把连续强音削平。最后一级只处理残余尖峰。
const ensemble = softLimit(0.175, 0.03, -5.95)

export function connectOutput(context: AudioContext, output: GainNode) {
  const compressor = context.createDynamicsCompressor()
  const limiter = context.createWaveShaper()
  output.connect(compressor).connect(limiter).connect(context.destination)
  let active: boolean | undefined
  function setRecording(recording: boolean) {
    if (active === recording) return
    active = recording
    compressor.threshold.value = recording ? -20 : -12
    compressor.knee.value = recording ? 5 : 10
    compressor.ratio.value = recording ? 16 : 8
    compressor.attack.value = recording ? 0.0004 : 0.003
    compressor.release.value = recording ? 0.06 : 0.18
    limiter.curve = recording ? ensemble : solo
  }
  setRecording(false)
  return setRecording
}
