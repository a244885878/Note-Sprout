// 全程左右反相的双声道在分轨器内部合成单声道时会被当成静音。
// 只操作本次导入刚解码的缓冲，保留原文件、文件摘要和正常的宽声场。
export function prepareLead(audio: AudioBuffer) {
  if (audio.numberOfChannels !== 2 || audio.duration < 0.1) return
  const left = audio.getChannelData(0)
  const right = audio.getChannelData(1)
  let energy = 0
  for (let i = 0; i < left.length; i++) {
    // 允许量化和重采样留下极小的残差。任一位置有实际中置声就不改整首极性。
    if (Math.abs(left[i]! + right[i]!) > 4 / 32768) return
    energy += left[i]! ** 2
  }
  // 以左侧为准也消除右侧取反、重采样产生的一位量化误差。
  if (energy > left.length * 1e-6) right.set(left)
}
