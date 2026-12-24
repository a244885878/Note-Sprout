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
// 合奏时原录音由媒体元素播放，最大增益约 0.722。只处理琴声，给鼓点、
// 重采样峰值和手弹重叠留空间。抵消压缩器的自动增益，最后再收住极短的尖峰。
const ensemble = softLimit(0.205, 0.03, -4.65)

export function connectOutput(context: AudioContext, output: GainNode) {
  const compressor = context.createDynamicsCompressor()
  const limiter = context.createWaveShaper()
  output.connect(compressor).connect(limiter).connect(context.destination)
  let active: boolean | undefined
  function setRecording(recording: boolean) {
    if (active === recording) return
    active = recording
    compressor.threshold.value = recording ? -18 : -12
    compressor.knee.value = recording ? 6 : 10
    compressor.ratio.value = recording ? 16 : 8
    compressor.attack.value = recording ? 0.001 : 0.003
    compressor.release.value = recording ? 0.075 : 0.18
    limiter.curve = recording ? ensemble : solo
  }
  setRecording(false)
  return setRecording
}
