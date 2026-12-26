import { maxAudioSeconds } from '../transcribe/audio'

const rate = 22050
const frameBytes = 4

// 只接受 voice.mjs 在本机生成的双声道 PCM16。其他文件继续交给媒体元素。
export async function readBacking(blob: Blob) {
  const size = blob.size - 44
  if (size <= 0 || size % frameBytes || size > rate * frameBytes * maxAudioSeconds) return
  const bytes = await blob.arrayBuffer()
  const header = new DataView(bytes, 0, 44)
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(bytes, i, 4))
  if (
    tag(0) !== 'RIFF' ||
    tag(8) !== 'WAVE' ||
    tag(12) !== 'fmt ' ||
    tag(36) !== 'data' ||
    header.getUint32(4, true) !== size + 36 ||
    header.getUint32(16, true) !== 16 ||
    header.getUint16(20, true) !== 1 ||
    header.getUint16(22, true) !== 2 ||
    header.getUint32(24, true) !== rate ||
    header.getUint32(28, true) !== frameBytes * rate ||
    header.getUint16(32, true) !== frameBytes ||
    header.getUint16(34, true) !== 16 ||
    header.getUint32(40, true) !== size
  )
    return
  return new DataView(bytes, 44)
}

export type BackingInput = { samples: DataView; bus: AudioNode; volume: AudioParam }

// 取落键后 110 ms 内与琴槌重叠的伴奏。22.05 kHz 双声道 PCM，
// 1.2–3 kHz 二阶带通。跳过前 5 ms 的滤波起振，两侧分别计功率，
// 避免声像很宽的吉他或鼓在合并单声道时抵消。这里只读原采样。
export function attackLevel(samples: DataView, start: number, seconds: number) {
  const first = Math.round(start * rate)
  const last = Math.min(
    Math.floor(samples.byteLength / frameBytes),
    first + Math.round(Math.min(0.11, seconds) * rate),
  )
  const from = first + Math.round(0.005 * rate)
  if (first < 0 || last <= from) return
  let power = 0
  for (const channel of [0, 2]) {
    let a = 0,
      b = 0
    for (let i = first; i < last; i++) {
      const x = (samples.getInt16(i * frameBytes + channel, true) / 32768) * 0.20775191
      const y = x + a
      a = b + 1.3534365 * y
      b = -x - 0.58449617 * y
      if (i >= from) power += y * y
    }
  }
  return 10 * Math.log10(1e-10 + power / (2 * (last - from)))
}

// 原调原速让伴奏和琴键共用音频时钟，不依赖媒体元素首次出声的时间。
// 只展开当前和下一段两秒的音频，六分钟的原始 PCM 仍只占约 32 MB。
export function recordedPcm(context: BaseAudioContext, { samples, bus, volume }: BackingInput) {
  const frames = samples.byteLength / frameBytes
  const sources = new Map<AudioBufferSourceNode, number>()
  let output: GainNode | undefined
  let origin = 0,
    next = 0,
    level = 0
  function cancel() {
    if (!output) return
    const t = context.currentTime
    output.gain.cancelScheduledValues(t)
    output.gain.setValueAtTime(output.gain.value, t)
    output.gain.linearRampToValueAtTime(0, t + 0.004)
    for (const [source, end] of sources) {
      if (end > t + 0.005) source.stop(t + 0.005)
    }
    sources.clear()
    output = undefined
  }
  function schedule(now: number, position: number) {
    // 跟练中接指允许 80 ms 的误差，停下或重新选点才从新位置启播。
    if (output && Math.abs(now - position - origin) > 0.081) cancel()
    if (!output) {
      next = Math.round(position * rate)
      if (next >= frames) return
      origin = Math.ceil(now * context.sampleRate) / context.sampleRate - next / rate
      output = context.createGain()
      output.connect(bus)
      level = volume.value
      output.gain.setValueAtTime(next ? 0 : level, now)
      if (next) output.gain.linearRampToValueAtTime(level, now + 0.003)
    } else if (level !== volume.value) {
      level = volume.value
      output.gain.setTargetAtTime(level, now, 0.005)
    }
    // 浏览器长时间停帧后从当前拍恢复，不从上一段的末尾追赶。
    next = Math.max(next, Math.ceil((now - origin) * rate - 1e-6))
    if (next >= frames || origin + next / rate > now + 0.36) return
    const duration = Math.min(rate * 2, frames - next)
    // 声卡通常在 44.1 或 48 kHz 工作。给重采样保留下一段开头的样本，
    // 在同一输出采样点切换音源，避免浏览器用零填充上一段末尾。
    const count = Math.min(duration + 4, frames - next)
    const buffer = context.createBuffer(2, count, rate)
    const a = buffer.getChannelData(0),
      b = buffer.getChannelData(1)
    for (let i = 0; i < count; i++) {
      const offset = (next + i) * frameBytes
      a[i] = samples.getInt16(offset, true) / 32768
      b[i] = samples.getInt16(offset + 2, true) / 32768
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(output)
    sources.set(source, origin + (next + duration) / rate)
    source.onended = () => sources.delete(source)
    source.start(origin + next / rate)
    next += duration
    if (next < frames) source.stop(origin + next / rate)
  }
  return { cancel, schedule }
}
