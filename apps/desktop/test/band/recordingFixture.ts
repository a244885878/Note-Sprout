import type { Phrasing } from '../../src/library/score/phrasing'

// 和本机分轨相同的 22.05 kHz 双声道 PCM16 文件，左右各有一个测试脉冲。
export function recordingWave() {
  const rate = 22050
  const bytes = new DataView(new ArrayBuffer(44 + rate * 4 * 5))
  const put = (at: number, tag: string) =>
    [...tag].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF')
  put(8, 'WAVEfmt ')
  put(36, 'data')
  bytes.setUint32(4, bytes.byteLength - 8, true)
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 2, true)
  bytes.setUint32(24, rate, true)
  bytes.setUint32(28, rate * 4, true)
  bytes.setUint16(32, 4, true)
  bytes.setUint16(34, 16, true)
  bytes.setUint32(40, bytes.byteLength - 44, true)
  bytes.setInt16(44, 8192, true)
  bytes.setInt16(46, -8192, true)
  bytes.setInt16(44 + 2 * rate * 4, 4096, true)
  return bytes.buffer
}

// 只有可控的基频、泛音和包络。相同的谱可以对应连滑、另一次发声或收尾。
export function voice(
  pitch: (ms: number) => number,
  level: (ms: number) => number = () => 0.3,
  bright: (ms: number) => number = () => 0.12,
) {
  const bytes = new ArrayBuffer(44100)
  const pcm = new DataView(bytes)
  let phase = 0
  for (let i = 0; i < 22050; ++i) {
    const t = i / 22.05
    phase += 2 * Math.PI * (440 / 22050) * 2 ** ((pitch(t) - 69) / 12)
    pcm.setInt16(
      i * 2,
      Math.round(32767 * level(t) * (Math.sin(phase) + bright(t) * Math.sin(phase * 4))),
      true,
    )
  }
  return bytes
}

export const glide = (t: number) => 60 + Math.max(0, Math.min(1, (t - 186) / 130))

export function curves(rows: Phrasing) {
  return rows.map(([s, e]) => {
    const n = Math.ceil((e - s) / 10)
    return {
      step: 0.01,
      levels: Array<number>(n).fill(1),
      brightness: Array<number>(n).fill(45),
      cents: Array<number>(n).fill(0),
      backingDb: -24,
      pianoDipDb: 0,
      pianoBalanceDb: 1,
    }
  })
}

export function sungGlide() {
  const bump = (t: number) => Math.max(0, 1 - Math.abs(t - 685) / 65)
  const pitch = (t: number) => glide(t + 80) + bump(t)
  const level = (t: number) =>
    0.25 - 0.046 * Math.max(0, 1 - Math.abs(t - 627) / 33) + 0.064 * bump(t)
  const audio = voice(pitch, level, (t) => (t < 705 ? 0.08 : 0.28))
  return { audio, bump, pitch }
}
