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
  const drive = context.createGain()
  const compressor = context.createDynamicsCompressor()
  const lead = context.createGain()
  const limiter = context.createWaveShaper()
  drive.connect(compressor)
  lead.connect(limiter).connect(context.destination)
  // 强音连续触发压缩会把下一字也压低。先给琴槌留出 4 dB，
  // 再在压缩后补回大部分响度。伴奏由媒体元素独立播放。
  const headroom = 4
  function balance(start: number, backingDb: number) {
    if (!active && start <= context.currentTime) return
    // 轻伴奏加 1 dB，强伴奏最多 4 dB。让响度跟随乐句缓变，
    // 相邻的短键仍按原力度区分重音和经过音。
    const density = Math.min(1, Math.max(0, (backingDb + 33) / 12))
    const db = 1 + 3 * density
    drive.gain.setTargetAtTime(10 ** (-headroom / 20), start, 0.2)
    lead.gain.setTargetAtTime(10 ** ((db + headroom - 0.3) / 20), start, 0.2)
  }
  function cancelBalance(at: number) {
    drive.gain.cancelScheduledValues(at)
    lead.gain.cancelScheduledValues(at)
  }
  function resetBalance() {
    const now = context.currentTime
    cancelBalance(now)
    drive.gain.setTargetAtTime(1, now, 0.015)
    lead.gain.setTargetAtTime(1, now, 0.015)
  }
  let active: boolean | undefined
  function setRecording(recording: boolean) {
    if (active === recording) return
    // 首批示范音符早于界面切入播放状态就已排好。启用时保留这些
    // 自动化事件，离开合奏时取消它们，独奏始终直通原限幅器。
    if (active !== undefined) {
      output.disconnect()
      compressor.disconnect()
    }
    if (active) resetBalance()
    output.connect(recording ? drive : compressor)
    compressor.connect(recording ? lead : limiter)
    active = recording
    compressor.threshold.value = recording ? -20 : -12
    compressor.knee.value = recording ? 5 : 10
    compressor.ratio.value = recording ? 16 : 8
    compressor.attack.value = recording ? 0.0004 : 0.003
    compressor.release.value = recording ? 0.06 : 0.18
    limiter.curve = recording ? ensemble : solo
  }
  setRecording(false)
  return {
    setRecording,
    balance,
    resetBalance,
    cancelBalance,
  }
}
