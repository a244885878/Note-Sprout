type Sample = Pick<AudioBuffer, 'sampleRate' | 'numberOfChannels' | 'getChannelData'>
export type StringStrike = { buffer: Sample; speed: number; offset: number; start: number }

// 同键再击时两段实录的基音可能刚好相消。只在新采样的第一个周期内
// 找到与旧弦余振相合的位置。琴键依然准时触发，原来的定音与循环不变。
// 此处 speed 是采样播放速率，和练习的节拍速度无关。
export function stringOffset(
  previous: StringStrike,
  buffer: Sample,
  rootHz: number,
  speed: number,
  start: number,
) {
  const age = start - previous.start
  const rate = buffer.sampleRate
  const position = previous.offset + age * previous.speed
  if (age < 0.04 || age > 0.8 || position > 1 || previous.buffer.sampleRate !== rate) return 0

  // 采样的前几毫秒基本没有琴声，两档力度的实录基频略有差异。
  // 用实测速率换算同一时刻的两个采样点，在两声道上分别统计相关性。
  const from = Math.round(rate * 0.009)
  const to = Math.round(rate * 0.046)
  const period = Math.min(rate / rootHz, rate * 0.006)
  const scale = previous.speed / speed
  const origin = rate * position
  const channels = Math.min(previous.buffer.numberOfChannels, buffer.numberOfChannels)
  const pairs = []
  for (let ch = 0; ch < channels; ch++) {
    const old = previous.buffer.getChannelData(ch)
    const current = buffer.getChannelData(ch)
    if (old.length <= origin + to * scale || current.length < to + period) return 0
    pairs.push({ old, current })
  }

  // 最大约 6 毫秒，在触键前同步完成。不修改共享的波形或重采样。
  let best = 0.28
  let offset = 0
  for (let shift = 0; shift < period; shift += 2) {
    let dot = 0,
      a = 0,
      b = 0
    for (const { old, current } of pairs) {
      for (let i = from; i < to; i += 4) {
        const x = old[Math.round(origin + i * scale)]!
        const y = current[shift + i]!
        dot += x * y
        a += x * x
        b += y * y
      }
    }
    const match = dot / Math.sqrt(a * b + 1e-10)
    if (match > best) {
      best = match
      offset = shift
    }
  }
  return offset / rate
}
