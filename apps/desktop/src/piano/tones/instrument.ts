import fluidBank from '../../assets/FluidR3.bin?url&inline'
import folkBank from '../../assets/Folk.bin?url&inline'
import { decodeGrand, grandZones, type Layer } from '../sound/grand'
import { timbres, type Tone } from './timbres'
import { frequency } from '@notesprout/music-theory'

// FluidR3 (MIT)、民乐 (CC0) 和 VSCO 2 CE 立式钢琴 (CC0) 共用 PCM16，
// 每个采样按 3 字节对齐，避免在首次按键时解码整个音色库。
type Tuning = [seconds: number, cents: number][]
export type Zone = [
  key: number,
  hz: number,
  offset: number,
  frames: number,
  loop: number,
  tuning: Tuning,
  channels?: 2,
]
const rate = 24000

const zones = {} as Record<Tone, Zone[]>
function openBank(bank: string, base = 0) {
  const start = bank.indexOf(',') + 1
  const data = start + 8 + (Number(atob(bank.slice(start, start + 8))) * 4) / 3
  const index = JSON.parse(atob(bank.slice(start + 8, data))) as Partial<typeof zones>
  // 多个文件共用连续的字节地址。只合并索引，避免复制整段 Base64。
  for (const rows of Object.values(index)) {
    for (const zone of rows) zone[2] += base
  }
  Object.assign(zones, index)
  return { bank, base, data, bytes: ((bank.length - data) * 3) / 4 }
}
const fluid = openBank(fluidBank)
const folk = openBank(folkBank, fluid.bytes)
const cache = new WeakMap<BaseAudioContext, Map<Zone, AudioBuffer>>()
type PianoSample = Pick<AudioBuffer, 'getChannelData'> &
  Partial<Pick<AudioBuffer, 'numberOfChannels'>>
const centers = new WeakMap<PianoSample, Float32Array>()
// 两侧麦克风保留声像，响度与延音按照合成单声道之后的琴声测量。
function center(buffer: PianoSample) {
  const left = buffer.getChannelData(0)
  if (buffer.numberOfChannels !== 2) return left
  const saved = centers.get(buffer)
  if (saved) return saved
  const right = buffer.getChannelData(1)
  const mid = new Float32Array(left.length)
  for (let i = 0; i < mid.length; i++) mid[i] = (left[i]! + right[i]!) * 0.5
  centers.set(buffer, mid)
  return mid
}
const attacks = new WeakMap<PianoSample, number>()
const pianoLevels = new WeakMap<PianoSample, number>()
const sustainLevels = new WeakMap<PianoSample, number>()
export const hammerHold = 0.058
export const hammerEnd = 0.135

// 不同音区的钢琴录音已按平均响度归一，但锤击相对音身的峰值仍可相差一倍。
// 仅测量采样开头，每个分区只读一次，不能直接裁剪波形。
export function hammerGain(buffer: PianoSample) {
  const saved = attacks.get(buffer)
  if (saved !== undefined) return saved
  const samples = center(buffer)
  let peak = 0
  for (const sample of samples.subarray(0, rate * 0.1)) peak = Math.max(peak, Math.abs(sample))
  let gain = Math.min(1, 0.4 / Math.max(0.001, peak))
  // 只按波峰削槌头，会把自然衰减的中音弦压成先弱后强。
  // 对比起音和音身的有效值，放开平稳的槌头，尖短的高音保留原有保护。
  if (gain < 1 && samples.length >= rate * 0.16) {
    let head = 0
    let body = 0
    for (let i = 0; i < rate * 0.06; i++) {
      head += samples[i]! ** 2
      body += samples[i + rate * 0.1]! ** 2
    }
    const limit = 1.35 * Math.sqrt(body / Math.max(1e-6, head))
    gain = Math.max(gain, Math.min(1, 0.58 / peak, limit))
  }
  attacks.set(buffer, gain)
  return gain
}

// 不同分区的琴槌峰值相近时，听到的音身仍有轻重差别。按实际琴槌包络
// 计算前 120 ms 的有效值，整段采样只用一个增益，保留键内的自然衰减。
function pianoLevel(buffer: PianoSample) {
  const saved = pianoLevels.get(buffer)
  if (saved !== undefined) return saved
  const samples = center(buffer)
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
  const gain = rms > 0.01 ? 0.132 / rms : 1
  pianoLevels.set(buffer, gain)
  return gain
}

// 弹唱的分解和弦和上方旋律往往相隔两个八度，允许更宽的分区补偿。
// 轻触高音弦时保留与重音的反差，低音区不随之变轻。
export function leadGain(buffer: PianoSample) {
  return Math.max(0.86, Math.min(1.12, pianoLevel(buffer)))
}

export function pedalGain(buffer: PianoSample, midi: number, velocity: number) {
  const balance = Math.max(0.76, Math.min(1.28, pianoLevel(buffer)))
  const treble = Math.max(0, Math.min(1, (midi - 44) / 32))
  return 1.08 * balance * Math.min(1, velocity / 57) ** treble
}

// 不同琴弦采样从音身到循环点的衰减相差十余分贝。只托住衰减过快的
// 长音，让循环前仍保留约 10 dB 的自然回落，不能用再次触键补音量。
export function sustainGain(buffer: PianoSample, loopStart: number) {
  const saved = sustainLevels.get(buffer)
  if (saved !== undefined) return saved
  const samples = center(buffer)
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

export function zoneFor(tone: Tone | Layer, midi: number) {
  const rows = tone in zones ? zones[tone as Tone] : (grandZones(tone as Layer) ?? zones.piano)
  return rows.reduce((a, b) => (Math.abs(midi - a[0]) <= Math.abs(midi - b[0]) ? a : b))
}

// 手弹与示范共用音色变化范围。萨克斯的高次泛音突出，避免把齿音放大成刺耳的峰。
export function toneCutoff(
  tone: Tone,
  expressive: boolean,
  pitch: number,
  strength: number,
  brightness: number,
) {
  if (expressive && tone === 'saxophone')
    return Math.max(1170, pitch * 2.3) + strength * 1230 + brightness * 2270
  // 人声曲线已经在调节吹奏、运弓的音量。轻声处留住音头，避免音色也随之消失。
  const cutoff = Math.max(1200, pitch * 2.5) + strength * 2000 + brightness * 3800
  return expressive ? cutoff + 950 - brightness * 420 : cutoff
}

function decode(context: BaseAudioContext, zone: Zone) {
  let buffers = cache.get(context)
  if (!buffers) cache.set(context, (buffers = new Map()))
  const hit = buffers.get(zone)
  if (hit) return hit
  const [, , offset, frames] = zone
  const audio = context.createBuffer(zone[6] ?? 1, frames, rate)
  if (zone[6] === 2) {
    decodeGrand(audio, zone)
    buffers.set(zone, audio)
    return audio
  }
  const { bank, data, base } = offset >= folk.base ? folk : fluid
  const from = data + ((offset - base) * 4) / 3
  const bytes = atob(bank.slice(from, from + Math.ceil((frames * 2) / 3) * 4))
  const mono = audio.getChannelData(0)
  for (let i = 0; i < frames; i++) {
    const pcm = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8)
    mono[i] = ((pcm << 16) >> 16) / 32768
  }
  buffers.set(zone, audio)
  return audio
}

export function instrument(
  context: BaseAudioContext,
  tone: Tone,
  midi: number,
  velocity: number,
  layer?: Layer,
) {
  const zone = zoneFor(tone === 'piano' && layer ? layer : tone, midi)
  const [key, unit, , frames, loop, tuning] = zone
  const target = frequency(midi)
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
  // 八音盒低音簧片的非整数泛音（约 21.7 倍频）比本音更响。保留金属触点和
  // 四次谐波，随琴键而非采样分区移动截止频率。
  const ceiling = tone === 'box' ? target * (7.5 + velocity / 28) : Infinity
  body.frequency.value = Math.min(
    ceiling,
    context.sampleRate * 0.46,
    Math.max(target * 1.5, unit * 2, cutoff),
  )
  source.connect(body)
  function start(at: number, skip = 0) {
    // 持续乐器向下移调数个八度时，原来的弓头或气头会被拉长数倍。
    // 只缩短超出真实音域的前导，不截断拨弦或正常演奏范围内的起音。
    if (!timbres[tone].decay && key - midi > 10) {
      skip = Math.max(skip, Math.min(0.064, (key - midi - 10) * 0.0025))
    }
    // 定音数据用原采样时间。detune 只校正录音，主旋律滑音仍由 playbackRate
    // 表达。续播或连奏跳过音头时，从当前采样位置插值，不能重放起音的校正。
    if (tuning.length) {
      const ratio = unit / target
      let i = 0
      while (i + 1 < tuning.length && tuning[i + 1]![0] <= skip) i++
      const [time, cents] = tuning[i]!
      const next = tuning[i + 1]
      const initial =
        next && time < skip ? cents + ((skip - time) / (next[0] - time)) * (next[1] - cents) : cents
      source.detune.setValueAtTime(initial, at)
      if (time > skip) source.detune.setValueAtTime(initial, at + (time - skip) * ratio)
      while (++i < tuning.length) {
        const [second, offset] = tuning[i]!
        source.detune.linearRampToValueAtTime(offset, at + (second - skip) * ratio)
      }
    }
    source.start(at, skip)
  }
  return { source, start, body, key, unit, hz: source.playbackRate }
}
