import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import {
  demoBackingGain,
  linePoints,
  struckTones,
  sustainedTones,
  type Breath,
  type Command,
} from './bridge'
import { liveSamples } from './samples'
import type { Recording } from './preview/previewRequest'

type Status = {
  frames: number
  started: number
  voices: number
  peakVoices: number
  peak: number
  dropped: number
  backingFrames: number
  interrupted: number
}
export type CaptureBlock = {
  state: 0 | 1 | 2 | 3 | 4
  origin: number
  samples: Float32Array
  events: Float64Array
}
type LeadArgs = [
  id: number,
  zone: number,
  midi: number,
  at: number,
  duration: number,
  offset: number,
  velocity: number,
  rms: number,
]
type Addon = {
  phrasing(beatUs: number, line: Int32Array): Int32Array
  init(version: number): number
  zone(samples: Uint8Array, frames: number, channels: number, loop: number, hz: number): number
  piano(index: number, points: Float64Array): number
  tuning(index: number, points: Float64Array): number
  lineTuning(index: number, points: Float64Array): number
  pluck(index: number, kind: number): number
  stage(samples: Uint8Array, frames: number, channels: number, hz: number): number
  discard(): void
  swap(profile: number): number
  start(muted: number): number
  close(): void
  status(): Status
  send(...args: number[]): number
  lead(
    ...args: [
      ...LeadArgs,
      softness: number,
      before: number,
      after: number,
      support: number,
      warmth: number,
      seconds: number,
      dropDb: number,
      damping?: Float32Array,
    ]
  ): number
  line(
    ...args: [
      ...LeadArgs,
      entry: number,
      attack: number,
      before: number,
      after: number,
      endDb: number,
      seconds: number,
      dropDb: number,
      motion?: Float32Array,
    ]
  ): number
  band(...args: number[]): number
  beginCapture(): number
  endCapture(): number
  pullCapture(): CaptureBlock
  pcm(samples: Uint8Array, frames: number): number
  render(frames: number, target?: Float32Array): Float32Array
}

const range = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const idOk = (n: number) => Number.isSafeInteger(n) && range(n, 1, 2147483647)

function validBreath(value?: Breath) {
  return (
    value === undefined ||
    (!!value && range(value.seconds, 0.005, 0.32) && range(value.dropDb, 0, 9))
  )
}

function controlPoints(value: Float32Array, length: number) {
  return (
    value instanceof Float32Array &&
    value.buffer instanceof ArrayBuffer &&
    value.length === length &&
    value.byteLength === value.buffer.byteLength
  )
}

function validDamping(value: Float32Array) {
  if (!controlPoints(value, linePoints) || value[0] !== 0) return false
  for (let i = 1; i < value.length; i++) if (!range(value[i]!, value[i - 1]!, 8)) return false
  return true
}

function validMotion(value: Float32Array, fixedPitch: boolean) {
  if (!controlPoints(value, 2 * linePoints)) return false
  const limit = fixedPitch ? 0 : 65
  for (let i = 0; i < value.length; i += 2)
    if (!range(value[i]!, -limit, limit) || !range(value[i + 1]!, -8, 2)) return false
  return true
}

// 最初的拨弦噪声与木片敲击会使短窗偏调。只在紧邻的第二个校音点与它分歧较大时，
// 让稳定段主导起音，后面的校音点不变。采样文件、手弹和伴奏仍用原声。
function leadTuning(name: string, tuning: [number, number][]) {
  const points = new Float64Array(tuning.flat())
  const [attack, body] = tuning
  if (
    (name === 'harp' || name === 'marimba') &&
    attack &&
    body &&
    attack[0] < 0.035 &&
    body[0] < 0.08 &&
    Math.abs(attack[1] - body[1]) > 5
  ) {
    points[1] = 0.2 * attack[1] + 0.8 * body[1]
  }
  return points
}

export function openAudio(
  mode: 'live' | 'muted' | 'offline',
  recordings?: Recording[],
  instruments?: ReadonlySet<string>,
) {
  const addon = createRequire(__filename)('./audio.node') as Addon
  if (addon.init(1) !== 1) throw new Error('音频核心版本不匹配')
  const zones = new Map<string, { key: number; index: number }[]>()
  const folk =
    mode !== 'offline' || ['erhu', 'guzheng', 'dizi'].some((name) => instruments?.has(name))
  for (const bank of !folk ? ['FluidR3', 'Grand'] : ['FluidR3', 'Grand', 'Folk']) {
    const file = readFileSync(join(__dirname, 'renderer/banks', bank + '.bin'))
    const offset = 6 + Number(file.subarray(0, 6))
    type Zone = [number, number, number, number, number, [number, number][], number?]
    const rows = JSON.parse(file.toString('utf8', 6, offset)) as Record<string, Zone[]>
    for (const [name, items] of Object.entries(rows)) {
      if (mode === 'offline' && bank !== 'Grand' && name !== 'piano' && !instruments?.has(name))
        continue
      zones.set(
        name,
        items.map(([key, hz, start, frames, loop, tuning, channels = 1]) => {
          const begin = offset + start
          // 核心会持有副本，只有起点未按 16 位对齐时才需要临时缓冲。
          const view = file.subarray(begin, begin + frames * channels * 2)
          const pcm = view.byteOffset % 2 ? Uint8Array.from(view) : view
          const index = addon.zone(pcm, frames, channels, loop, hz)
          if (index < 0) throw new Error('采样分区损坏')
          if (bank === 'Grand' || name === 'piano') {
            if (!addon.piano(index, new Float64Array(tuning.flat())))
              throw new Error('钢琴采样校正数据损坏')
          } else if (name === 'acoustic' || name === 'box') {
            if (!addon.pluck(index, name === 'acoustic' ? 1 : 2))
              throw new Error('拨弦采样配置无效')
          } else if (tuning.length) {
            // 小号和二胡的分轨复测未显示稳定改善，管风琴不使用人声滑音。
            const adjust = sustainedTones.has(name) && !['organ', 'trumpet', 'erhu'].includes(name)
            const configure = adjust ? addon.lineTuning : addon.tuning
            if (!configure(index, leadTuning(name, tuning))) throw new Error('乐器采样校音数据损坏')
          }
          return { key, index }
        }),
      )
    }
  }
  if (mode === 'offline')
    recordings?.forEach(({ key, pcm, channels }, i) => {
      const index = addon.zone(
        pcm,
        pcm.length / (2 * channels),
        channels,
        0,
        440 * 2 ** ((key - 69) / 12),
      )
      if (index < 0) throw new Error('单音采样无效')
      zones.set('sample-' + i, [{ key, index }])
    })
  // 合成伴奏中的三种打击乐使用短的预生成波形，音频线程只读采样。
  for (const name of ['kick', 'snare', 'hat']) {
    const data = new Int16Array(name === 'hat' ? 1536 : name === 'snare' ? 3960 : 5280)
    let phase = 0,
      seed = 239,
      previous = 0
    for (let i = 0; i < data.length; i++) {
      const t = i / 24000
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = seed / 2147483648 - 1
      phase += (2 * Math.PI * (name === 'kick' ? 47 + 95 * Math.exp(-t * 40) : 175)) / 24000
      const value =
        name === 'kick'
          ? Math.sin(phase)
          : name === 'hat'
            ? (noise - previous) * 0.22
            : 0.38 * noise + 0.24 * Math.sin(phase)
      previous = noise
      data[i] = Math.round(27000 * value * Math.exp((-6 * i) / data.length))
    }
    zones.set(name, [
      { key: 69, index: addon.zone(new Uint8Array(data.buffer), data.length, 1, 0, 440) },
    ])
  }
  const start = () => !!addon.start(Number(mode === 'muted'))
  if (mode !== 'offline' && !start()) {
    addon.close()
    throw new Error('无法打开本机音频输出')
  }
  const time = (s: Status) => s.frames / 48000
  let status = addon.status()
  const send = (
    op: number,
    id = 0,
    zone = 0,
    midi = 0,
    manual = 0,
    at = 0,
    duration = 0,
    offset = 0,
    value = 0,
    tail?: number,
  ) =>
    tail === undefined
      ? !!addon.send(op, id, zone, midi, manual, at, duration, offset, value)
      : range(tail, 0.11, 1.2) &&
        !!addon.send(op, id, zone, midi, manual, at, duration, offset, value, tail)
  const live = liveSamples(addon, (bits) => send(8, 0, bits))
  function command(event: Command) {
    if (!event || typeof event !== 'object') return false
    switch (event.type) {
      case 'strike': {
        const n = event.note
        if (
          !n ||
          !idOk(n.id) ||
          !Number.isInteger(n.midi) ||
          !range(n.midi, 0, 127) ||
          !range(n.at, 0, time(status) + 8) ||
          !range(n.duration, 0.001, 3600) ||
          !range(n.offset, 0, 3600) ||
          !range(n.velocity, 0, 127) ||
          (n.leadRms !== undefined &&
            (n.manual || n.accompaniment || !range(n.leadRms, 0, 0.18))) ||
          (n.line !== undefined &&
            (!n.line ||
              !n.leadRms ||
              n.contour !== undefined ||
              n.tail !== undefined ||
              !sustainedTones.has(n.tone) ||
              !range(n.line.entry, 0, 0.16) ||
              !range(n.line.attack, 0.002, 0.05) ||
              !range(n.line.before, 0, 0.05) ||
              !range(n.line.after, 0.01, 0.11) ||
              !range(n.line.endDb, -4, 2) ||
              !validBreath(n.line.breath) ||
              (n.line.motion !== undefined && !validMotion(n.line.motion, n.tone === 'organ')))) ||
          (n.contour !== undefined &&
            (!n.contour ||
              !n.leadRms ||
              n.tail !== undefined ||
              !struckTones.has(n.tone) ||
              !range(n.contour.softness, 0, 1) ||
              !range(n.contour.before, 0, 0.05) ||
              !range(n.contour.after, 0.01, 0.11) ||
              !range(n.contour.support, 0, 6) ||
              !validBreath(n.contour.breath) ||
              (n.contour.damping !== undefined && !validDamping(n.contour.damping)) ||
              (n.contour.warmth !== undefined && !range(n.contour.warmth, 0, 1)))) ||
          (n.touch !== undefined && !range(n.touch, 0, 127)) ||
          (n.tail !== undefined &&
            (n.manual ||
              !range(n.tail, 0.11, 1.2) ||
              !['piano', 'gentle', 'normal', 'firm'].includes(n.tone))) ||
          (n.accompaniment !== undefined &&
            (typeof n.accompaniment !== 'boolean' ||
              (n.accompaniment && (n.manual || n.tail !== undefined)))) ||
          typeof n.manual !== 'boolean'
        )
          return false
        const bank = zones.get(n.tone)
        if (!bank?.length) return false
        const local =
          n.touch !== undefined && ['piano', 'gentle', 'normal', 'firm'].includes(n.tone)
            ? live.lookup(n.midi, n.touch, n.offset)
            : undefined
        const zone =
          local ??
          bank.reduce((a, b) => (Math.abs(a.key - n.midi) <= Math.abs(b.key - n.midi) ? a : b))
            .index
        if (n.leadRms && local === undefined && (n.line || n.contour)) {
          const args: LeadArgs = [
            n.id,
            zone,
            n.midi,
            n.at,
            n.duration,
            n.offset,
            n.velocity,
            n.leadRms,
          ]
          const breath = n.line?.breath ?? n.contour?.breath
          const seconds = breath?.seconds ?? 0,
            drop = breath?.dropDb ?? 0
          if (n.line) {
            const { entry, attack, before, after, endDb, motion } = n.line
            return motion
              ? !!addon.line(...args, entry, attack, before, after, endDb, seconds, drop, motion)
              : !!addon.line(...args, entry, attack, before, after, endDb, seconds, drop)
          }
          const { softness, before, after, support, warmth = 0, damping } = n.contour!
          return damping
            ? !!addon.lead(
                ...args,
                softness,
                before,
                after,
                support,
                warmth,
                seconds,
                drop,
                damping,
              )
            : !!addon.lead(...args, softness, before, after, support, warmth, seconds, drop)
        }
        if (n.leadRms !== undefined)
          return !!addon.send(
            0,
            n.id,
            zone,
            n.midi,
            0,
            n.at,
            n.duration,
            n.offset,
            n.velocity,
            local === undefined ? (n.tail ?? 0) : 0,
            n.leadRms,
          )
        if (n.accompaniment)
          return !!addon.band(0, n.id, zone, n.midi, 0, n.at, n.duration, n.offset, n.velocity)
        return send(
          0,
          n.id,
          zone,
          n.midi,
          Number(n.manual),
          n.at,
          n.duration,
          n.offset,
          n.velocity,
          n.tail,
        )
      }
      case 'release':
        return idOk(event.id) && send(1, event.id)
      case 'retime':
        return (
          idOk(event.id) &&
          range(event.end, 0, time(status) + 3600) &&
          send(2, event.id, 0, 0, 0, event.end, 0, 0, 0, event.tail)
        )
      case 'pedal':
        return (
          typeof event.down === 'boolean' &&
          (event.depth === undefined || range(event.depth, 0, 1)) &&
          send(3, 0, 0, 0, Number(event.down), 0, 0, 0, event.depth ?? 0)
        )
      case 'gain':
        return range(event.value, 0, 1) && send(4, 0, 0, 0, 0, 0, 0, 0, event.value)
      case 'backing':
        return (
          range(event.at, 0, time(status) + 8) &&
          (event.vocalDemo === undefined || typeof event.vocalDemo === 'boolean') &&
          range(event.from, 0, 360) &&
          range(event.until, event.from, 360) &&
          send(
            5,
            0,
            0,
            0,
            0,
            event.at,
            event.until - event.from,
            event.from,
            event.vocalDemo ? demoBackingGain : 0,
          )
        )
      case 'stopBacking':
        return send(6)
      case 'silence':
        live.reset()
        return send(7)
      case 'beginTake':
        live.reset()
        return true
      default:
        return false
    }
  }
  return {
    command,
    beginCapture: () => !!addon.beginCapture(),
    endCapture: () => !!addon.endCapture(),
    pullCapture: () => addon.pullCapture(),
    phrasing(beatUs: number, line: Int32Array) {
      if (
        !Number.isSafeInteger(beatUs) ||
        beatUs < 150000 ||
        beatUs > 2000000 ||
        !(line instanceof Int32Array) ||
        !(line.buffer instanceof ArrayBuffer) ||
        line.byteLength !== line.buffer.byteLength ||
        !line.length ||
        line.length > 32000 ||
        line.length % 4
      )
        return null
      // 乐句只在准备试听时计算一次。原生入口还会检查逐音时间和音域。
      try {
        return addon.phrasing(beatUs, line)
      } catch {
        return null
      }
    },
    setPiano: live.select,
    updateBank: live.update,
    render: (frames: number, target?: Float32Array) =>
      target ? addon.render(frames, target) : addon.render(frames),
    pcm(bytes: Uint8Array) {
      if (!(bytes instanceof Uint8Array) || bytes.length % 4 || bytes.length > 360 * 22050 * 4)
        return false
      try {
        return !!addon.pcm(bytes, bytes.length / 4)
      } catch (error) {
        console.error('无法加载伴奏', error)
        return false
      }
    },
    poll() {
      status = addon.status()
      return { ...status, seconds: time(status) }
    },
    restart: start,
    close: () => addon.close(),
  }
}
