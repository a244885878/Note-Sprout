import { maxAudioSeconds } from '../../transcribe/pipeline/audio'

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

// 22.05 kHz 双声道 PCM，二阶 Butterworth 带通。两侧分别计功率，
// 避免声像很宽的吉他或鼓在合并单声道时抵消。这里只读原采样。
// 1.2–3 kHz，跳过前 5 ms 的滤波起振。
const hammer = {
  scale: 0.20775191,
  a1: 1.3534365,
  a2: 0.58449617,
  warmup: 0,
  skip: 0.005,
  window: 0.11,
}
// 55–150 Hz。低频起振较慢，用落键前 25 ms 预热。
const bass = {
  scale: 0.01335526,
  a1: 1.97262855,
  a2: 0.97328949,
  warmup: 0.025,
  skip: 0,
  window: 0.12,
}

// 短促的军鼓或拍手在 3–6 kHz 更明显，用来区分持续的吉他扫弦。
const rim = {
  scale: 0.31295616,
  a1: 0.42961623,
  a2: 0.37408768,
  warmup: 0,
  skip: 0.005,
  window: 0.056,
}
const bands = { hammer, bass, rim }

// 前 40 ms 和整个落键窗口共用一次滤波。两声道独立推进，保留各自的相位。
export function bandWindow(
  samples: DataView,
  start: number,
  seconds: number,
  kind: keyof typeof bands,
) {
  const band = bands[kind]
  const first = Math.round(start * rate)
  const begin = Math.max(0, first - Math.round(band.warmup * rate))
  const last = Math.min(
    Math.floor(samples.byteLength / frameBytes),
    first + Math.round(Math.min(band.window, seconds) * rate),
  )
  const from = first + Math.round(band.skip * rate)
  if (!(first >= 0 && last > from)) return
  const head = Math.min(last, first + Math.round(0.04 * rate))
  const { a1, a2 } = band
  const scale = band.scale / 32768
  let power = 0,
    early = 0
  let a = 0,
    b = 0,
    c = 0,
    d = 0
  for (let i = begin; i < last; i++) {
    const offset = i * frameBytes
    const left = samples.getInt16(offset, true) * scale
    const right = samples.getInt16(offset + 2, true) * scale
    const l = left + a,
      r = right + c
    a = b + a1 * l
    b = -left - a2 * l
    c = d + a1 * r
    d = -right - a2 * r
    if (i >= from) power += l * l + r * r
    if (i + 1 === head) early = power
  }
  const db = (sum: number, count: number) => 10 * Math.log10(1e-10 + sum / (2 * count))
  return { level: db(power, last - from), head: db(early, head - from) }
}

export function attackLevel(samples: DataView, start: number, seconds: number) {
  return bandWindow(samples, start, seconds, 'hammer')?.level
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
