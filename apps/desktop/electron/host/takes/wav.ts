import { open } from 'node:fs/promises'
import { Archive } from './archive'
import { blockFrames, rate, type Mix, type WaveInfo } from './model'
import { validId } from './writer'

export const outputRate = 44100
const radius = 64
const width = radius * 2
const perBlock = (blockFrames * 147) / 160
export function validMix(mix: Mix) {
  return (
    !!mix &&
    validId(mix.id) &&
    Array.isArray(mix.levels) &&
    mix.levels.length === 3 &&
    Array.from(mix.levels).every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
  )
}
function header(frames: number) {
  const bytes = frames * 4
  if (frames < 1 || !Number.isInteger(frames) || bytes + 36 > 0xffffffff)
    throw Error('超出 WAV 可用长度')
  const out = Buffer.alloc(44)
  out.write('RIFF')
  out.writeUInt32LE(36 + bytes, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(outputRate, 24)
  out.writeUInt32LE(outputRate * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(bytes, 40)
  return out
}

// 48 kHz → 44.1 kHz，160 个输入帧对应 147 个输出帧。预先计算归一化
// Blackman 窗低通核，保留前后各一小段分轨，块边界与整段卷积的位置一致。
function makeKernel() {
  const coeff = new Float64Array(147 * width)
  const cutoff = (2 * 21000) / rate
  for (let phase = 0; phase < 147; ++phase) {
    const base = phase * width
    let sum = 0
    for (let j = 0; j < width; ++j) {
      const d = j - radius + 1 - phase / 147
      const w = (Math.PI * d) / radius
      const window = 0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w)
      const value = window * (d === 0 ? cutoff : Math.sin(Math.PI * cutoff * d) / (Math.PI * d))
      coeff[base + j] = value
      sum += value
    }
    for (let j = 0; j < width; ++j) coeff[base + j] = coeff[base + j]! / sum
  }
  return coeff
}
export function resample(data: Float32Array, frames: number, coeff: Float64Array) {
  const output = new Float32Array(frames * 2)
  for (let i = 0; i < frames; i++) {
    const numerator = i * 160
    const index = (Math.floor(numerator / 147) + 1) * 2
    const base = (numerator % 147) * width
    let left = 0,
      right = 0
    for (let j = 0; j < width; j++) {
      const k = coeff[base + j]!
      left += k * data[index + 2 * j]!
      right += k * data[index + 2 * j + 1]!
    }
    output[2 * i] = left
    output[2 * i + 1] = right
  }
  return output
}

async function* chunks(archive: Archive, mix: Mix, total: number) {
  const [a, b, c] = mix.levels.map((x) => x / 100) as [number, number, number]
  const count = Math.ceil(total / blockFrames)
  const frames = Math.round((total * 147) / 160)
  const coeff = makeKernel()
  async function read(index: number) {
    if (index >= count) return new Float32Array()
    const { lead, band, voice } = await archive.read(mix.id, index)
    const out = new Float32Array(lead.length)
    for (let i = 0; i < out.length; ++i)
      out[i] = a * lead[i]! + b * band[i]! + c * (voice?.[i] ?? 0)
    return out
  }
  let last = new Float32Array(0)
  let current = await read(0)
  for (let i = 0; i < count; ++i) {
    const next = await read(i + 1)
    const padded = new Float32Array(current.length + 4 * radius)
    padded.set(last, 2 * radius - last.length)
    padded.set(current, 2 * radius)
    padded.set(next.subarray(0, 2 * radius), 2 * radius + current.length)
    const n = Math.min(perBlock, frames - i * perBlock)
    yield resample(padded, n, coeff)
    last = current.slice(-2 * radius)
    current = next
  }
}

// 先测量重采样后的峰值，再按全曲同一个系数写入。没有超出余量时不抬高静音和底噪。
export async function encodeWave(
  root: string,
  path: string,
  mix: Mix,
  progress: (n: number) => void,
): Promise<WaveInfo | null> {
  if (!validMix(mix)) throw Error('无效音量')
  const archive = new Archive(root)
  const work = await archive.describe(mix.id)
  const frames = Math.round((work.frames * 147) / 160)
  const head = header(frames)
  let peak = 0,
    done = 0,
    last = -1
  const report = (n: number) => {
    done += n
    const percent = Math.min(99, Math.floor((50 * done) / frames))
    if (percent !== last) {
      progress(percent)
      last = percent
    }
  }
  for await (const block of chunks(archive, mix, work.frames)) {
    for (let i = 0; i < block.length; i++) peak = Math.max(peak, Math.abs(block[i]!))
    if (!Number.isFinite(peak)) throw Error('混音数据损坏')
    report(block.length / 2)
  }
  if (peak < 1 / 65536) return null
  const gain = Math.min(1, 0.97 / peak)
  const file = await open(path, 'wx', 0o600)
  try {
    await file.writeFile(head)
    for await (const block of chunks(archive, mix, work.frames)) {
      const bytes = Buffer.allocUnsafe(block.length * 2)
      for (let i = 0; i < block.length; i++) {
        const x = block[i]! * gain * 32768
        if (!Number.isFinite(x) || Math.abs(x) > 32766) throw Error('原分轨已变化')
        // 量化到 16 位时加入三角分布抖动，纯静音帧保持为零。
        bytes.writeInt16LE(x === 0 ? 0 : Math.round(x + Math.random() - Math.random()), i * 2)
      }
      await file.writeFile(bytes)
      report(block.length / 2)
    }
    const bytes = 44 + frames * 4
    if ((await file.stat()).size !== bytes) throw Error('导出长度错误')
    await file.sync()
    return { peak, gain, frames, bytes }
  } finally {
    await file.close()
  }
}
