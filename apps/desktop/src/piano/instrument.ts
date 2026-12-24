import fluidBank from '../assets/FluidR3.bin?url&inline'
import folkBank from '../assets/Folk.bin?url&inline'
import type { Tone } from './timbres'

// FluidR3 GM 3.1 (MIT) 和民乐实录 (CC0)。静态站点与离线转谱工具共用 PCM16，
// 每个采样按 3 字节对齐，避免在首次按键时解码整个音色库。
type Zone = [key: number, hz: number, offset: number, frames: number, loop: number, drift: number]
const rate = 24000
const zones = {} as Record<Tone, Zone[]>
function openBank(bank: string, base = 0) {
  const start = bank.indexOf(',') + 1
  const data = start + 8 + (Number(atob(bank.slice(start, start + 8))) * 4) / 3
  const index = JSON.parse(atob(bank.slice(start + 8, data))) as Partial<typeof zones>
  // 两个文件共用连续的字节地址。只合并索引，避免复制整段 Base64。
  for (const rows of Object.values(index)) {
    for (const zone of rows) zone[2] += base
  }
  Object.assign(zones, index)
  return { bank, base, data, bytes: ((bank.length - data) * 3) / 4 }
}
const fluid = openBank(fluidBank)
const folk = openBank(folkBank, fluid.bytes)
const cache = new WeakMap<BaseAudioContext, Map<Zone, AudioBuffer>>()
type PianoSample = Pick<AudioBuffer, 'getChannelData'>
const attackPeaks = new WeakMap<PianoSample, number>()
const leadLevels = new WeakMap<PianoSample, number>()
const sustainLevels = new WeakMap<PianoSample, number>()
export const hammerHold = 0.058
export const hammerEnd = 0.135

// 不同音区的钢琴录音已按平均响度归一，但锤击相对音身的峰值仍可相差一倍。
// 仅测量采样开头，每个分区只读一次，不能直接裁剪波形。
export function hammerGain(buffer: PianoSample) {
  const saved = attackPeaks.get(buffer)
  if (saved !== undefined) return saved
  const samples = buffer.getChannelData(0).subarray(0, rate * 0.1)
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  const gain = Math.min(1, 0.4 / Math.max(0.001, peak))
  attackPeaks.set(buffer, gain)
  return gain
}

// 不同分区的琴槌峰值相近时，听到的音身仍有轻重差别。按实际琴槌包络
// 计算前 120 ms 的有效值，整段采样只用一个增益，保留键内的自然衰减。
export function leadGain(buffer: PianoSample) {
  const saved = leadLevels.get(buffer)
  if (saved !== undefined) return saved
  const samples = buffer.getChannelData(0)
  const from = 0.02 * rate,
    to = 0.14 * rate
  if (samples.length < to) return 1
  const hammer = hammerGain(buffer)
  let energy = 0
  for (let i = from; i < to; i++) {
    const fade = Math.max(0, Math.min(1, (i / rate - hammerHold) / (hammerEnd - hammerHold)))
    energy += (samples[i]! * (hammer + (1 - hammer) * fade)) ** 2
  }
  const rms = Math.sqrt(energy / (to - from))
  const gain = rms > 0.01 ? Math.max(0.86, Math.min(1.12, 0.136 / rms)) : 1
  leadLevels.set(buffer, gain)
  return gain
}

// 不同琴弦采样从音身到循环点的衰减相差十余分贝。只托住衰减过快的
// 长音，让循环前仍保留约 10 dB 的自然回落，不能用再次触键补音量。
export function sustainGain(buffer: PianoSample, loopStart: number) {
  const saved = sustainLevels.get(buffer)
  if (saved !== undefined) return saved
  const samples = buffer.getChannelData(0)
  const width = Math.round(0.12 * rate)
  const loop = Math.round(loopStart * rate)
  if (loop < 3 * width || loop > samples.length) return 1
  function power(from: number) {
    let sum = 0
    for (let i = from; i < from + width; i++) sum += samples[i]! ** 2
    return sum
  }
  const ratio = power(width) / Math.max(1e-6, power(loop - width))
  const gain = Math.max(1, Math.min(2.8, Math.sqrt(ratio * 0.1)))
  sustainLevels.set(buffer, gain)
  return gain
}

export function zoneFor(tone: Tone, midi: number) {
  return zones[tone].reduce((a, b) => (Math.abs(midi - a[0]) <= Math.abs(midi - b[0]) ? a : b))
}

// 手弹与示范共用音色变化范围。萨克斯的高次泛音突出，避免把齿音放大成刺耳的峰。
export function toneCutoff(
  tone: Tone,
  expressive: boolean,
  pitch: number,
  strength: number,
  brightness: number,
) {
  return tone === 'saxophone' && expressive
    ? Math.max(750, pitch * 2.3) + strength * 730 + brightness * 1150
    : Math.max(1200, pitch * 2.5) + strength * 2000 + brightness * 3800
}

function decode(context: BaseAudioContext, zone: Zone) {
  let buffers = cache.get(context)
  if (!buffers) cache.set(context, (buffers = new Map()))
  const hit = buffers.get(zone)
  if (hit) return hit
  const [, , offset, frames] = zone
  const { bank, data, base } = offset >= folk.base ? folk : fluid
  const from = data + ((offset - base) * 4) / 3
  const bytes = atob(bank.slice(from, from + Math.ceil((frames * 2) / 3) * 4))
  const audio = context.createBuffer(1, frames, rate)
  const mono = audio.getChannelData(0)
  for (let i = 0; i < frames; i++) {
    const pcm = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8)
    mono[i] = ((pcm << 16) >> 16) / 32768
  }
  buffers.set(zone, audio)
  return audio
}

export function instrument(context: BaseAudioContext, tone: Tone, midi: number, velocity: number) {
  const zone = zoneFor(tone, midi)
  const [key, unit, , frames, loop, drift] = zone
  const source = context.createBufferSource()
  source.buffer = decode(context, zone)
  if (loop) {
    source.loop = true
    source.loopStart = loop / rate
    source.loopEnd = frames / rate
  }
  const body = context.createBiquadFilter()
  body.type = 'lowpass'
  body.Q.value = -3
  // 保留录音的瞬态，轻触键更暗。高音区保护基音，避免低通把高音整个削掉。
  const cutoff =
    tone === 'acoustic' ? 950 + 5400 * (velocity / 110) ** 2 : 1000 + 8500 * (velocity / 110) ** 2
  body.frequency.value = Math.min(context.sampleRate * 0.46, Math.max(unit * 2, cutoff))
  source.connect(body)
  function start(at: number, skip = 0) {
    if (drift) {
      const ratio = unit / (440 * 2 ** ((midi - 69) / 12))
      // 钢琴只在接近循环时微调。拖动或续播到长音内部时，沿用对应位置的
      // 校正值，避免重新滑音或把自动化事件排在播放起点之前。
      const end = tone === 'piano' ? source.loopStart : 0.91
      const from = tone === 'piano' ? end - 0.16 : 0.36
      const progress = Math.min(1, Math.max(0, (skip - from) / (end - from)))
      source.detune.setValueAtTime(drift * progress, at + Math.max(0, from - skip) * ratio)
      if (skip < end) source.detune.linearRampToValueAtTime(drift, at + (end - skip) * ratio)
    }
    source.start(at, skip)
  }
  return { source, start, body, key, unit, hz: source.playbackRate }
}
