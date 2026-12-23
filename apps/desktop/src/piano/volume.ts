// 录音和琴键走不同的浏览器输出，合在一起时要预留瞬态与重采样余量。
// 只收缓合奏时默认值以上的总音量曲线。两路等比例，既不压缩录音也不重复混音。
export function performanceVolume(value: number, recording: boolean) {
  if (!recording || value <= 65) return value
  const extra = value - 65
  return 65 + extra / (1 + extra / 9)
}
