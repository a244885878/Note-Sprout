// 合奏时只收缓默认值以上的音量曲线，琴声和伴奏仍等比例。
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

// 钢琴和伴奏共用输出时，不再为每颗音都扣掉伴奏的最大可能峰值。
// 两路分别保持原增益，只有它们恰好同时很响时才保护最终输出。
const piano = softLimit(0.405, 0.065, -6.48)
const combined = softLimit(0.945, 0.049, 20 * Math.log10(2))

// 原来的上限按伴奏最大音量预留。在常用的 65% 下，连续琴键的
// 波峰也会被削平，产生额外泛音。按实际伴奏音量分配剩余空间。
// 每档按上沿计算，未知音量或最高档仍采用原来的安全上限。
const pianoLimits = [0.279, 0.257, 0.235, 0.213, 0.205].map((ceiling) =>
  softLimit(ceiling - 0.045, 0.045, -6.45),
)

function recordingLimit(volume?: number) {
  if (volume === undefined || !Number.isFinite(volume) || volume <= 0) return ensemble
  const index = Math.ceil((volume * 100 - 65) / 2)
  return pianoLimits[Math.max(0, Math.min(index, pianoLimits.length - 1))]!
}

export function connectOutput(context: BaseAudioContext, output: GainNode) {
  const drive = context.createGain()
  const compressor = context.createDynamicsCompressor()
  const lead = context.createGain()
  const limiter = context.createWaveShaper()
  drive.connect(compressor)
  lead.connect(limiter).connect(context.destination)
  let bus: GainNode | undefined
  function recordingBus() {
    if (!bus) {
      const guard = context.createWaveShaper()
      guard.curve = combined
      // WaveShaper 输入只能落在 ±1 内，先减半再在曲线中恢复。
      bus = context.createGain()
      bus.gain.value = 0.5
      bus.connect(guard).connect(context.destination)
    }
    return bus
  }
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
  let previous: Float32Array | undefined
  function setRecording(recording: boolean, pianoVolume?: number, shared = false) {
    const curve = recording ? (shared ? piano : recordingLimit(pianoVolume)) : solo
    if (previous !== curve) {
      if ((previous === piano) !== (curve === piano)) {
        limiter.disconnect()
        limiter.connect(curve === piano ? recordingBus() : context.destination)
      }
      limiter.curve = curve
      previous = curve
    }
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
  }
  setRecording(false)
  return {
    setRecording,
    recordingBus,
    balance,
    resetBalance,
    cancelBalance,
  }
}
