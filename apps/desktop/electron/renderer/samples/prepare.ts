import { sampleLimit } from '../../host/preview/previewRequest'

// 只读取单音容器的必要元数据，避免将长曲、异常采样率或多声道输入交给解码器。
export function bounded(data: ArrayBuffer) {
  const v = new DataView(data)
  const tag = (pos: number) => v.getUint32(pos)
  const fits = (rate: number, channels: number, frames: number) =>
    rate >= 8000 &&
    rate <= 192000 &&
    (channels === 1 || channels === 2) &&
    frames >= rate * 0.1 &&
    frames <= rate * 60
  if (v.byteLength < 42) return false
  if (tag(0) === 0x664c6143 && (v.getUint8(4) & 127) === 0 && (tag(4) & 0xffffff) === 34) {
    const format = tag(18)
    return fits(format >>> 12, ((format >>> 9) & 7) + 1, (format & 15) * 2 ** 32 + tag(22))
  }
  if (tag(0) !== 0x52494646 || tag(8) !== 0x57415645) return false
  let rate = 0,
    channels = 0,
    align = 0
  for (let at = 12; at + 8 <= data.byteLength && at <= 1024 * 1024;) {
    const size = v.getUint32(at + 4, true)
    if (at + 8 + size > data.byteLength) return false
    if (tag(at) === 0x666d7420) {
      if (size < 16 || rate) return false
      const codec = v.getUint16(at + 8, true)
      if (![1, 3, 65534].includes(codec)) return false
      channels = v.getUint16(at + 10, true)
      rate = v.getUint32(at + 12, true)
      align = v.getUint16(at + 20, true)
      if (!align || align > channels * 4 || align * 8 !== v.getUint16(at + 22, true) * channels)
        return false
    }
    if (tag(at) === 0x64617461)
      return !!align && size % align === 0 && fits(rate, channels, size / align)
    at += 8 + size + (size % 2)
  }
  return false
}

// 两轨使用共同起点和增益。按内置三档钢琴的前 250 ms 均方根校准，
// 真实触键力度仍由原生核心施加，强峰值单音优先保留峰值余量。
export function prepare(channels: Float32Array[], keyUp = false) {
  const length = channels[0]?.length ?? 0
  let peak = 0
  for (const data of channels) {
    if (data.length !== length) return
    for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(data[i]!))
  }
  if (!Number.isFinite(peak) || peak < 0.0005) return
  let start = 0
  while (start < length && channels.every((data) => Math.abs(data[start]!) < peak * 0.035)) start++
  start = Math.max(0, start - 60)
  const frames = Math.min(keyUp ? 8400 : sampleLimit, length - start)
  if (frames < 2400) return
  const width = Math.min(frames, 6000)
  let energy = 0
  for (const data of channels) for (let i = 0; i < width; i++) energy += data[start + i]! ** 2
  const rms = Math.sqrt(energy / (width * channels.length))
  if (rms < 1e-5) return
  const gain = Math.min(0.12 / rms, 0.95 / peak)
  const pcm = new Int16Array(frames * channels.length)
  const fade = Math.min(3600, Math.floor(frames / 5))
  for (const [c, data] of channels.entries())
    for (let i = 0; i < frames; i++) {
      const envelope = Math.min(1, i / 12, (frames - i - 1) / fade)
      pcm[frames * c + i] = Math.round(32767 * data[start + i]! * gain * envelope)
    }
  return new Uint8Array(pcm.buffer)
}
