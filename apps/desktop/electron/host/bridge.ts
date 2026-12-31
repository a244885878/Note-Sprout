import type { TakeAPI } from './takes/model'
import type { WholeRequest, Scans, Chunk } from './whole/wholeRequest'
import type { Preview } from './preview/previewRequest'
import type { Piano } from './piano'
import type { BankUpdate } from './samples'
import type { ReviewTask } from './review/reviewRequest'

// 只在有主唱旋律的分轨示范中使用。常速 PCM 与保调媒体走同一伴奏电平。
export const demoBackingGain = 0.71

// 消息只表达演奏动作，不传路径、脚本、设备句柄或通用 IPC 通道。
// 字尾收声从距离谱面终点 seconds 秒处开始。在最后制音之前最多收弱 dropDb。
export type Breath = { seconds: number; dropDb: number }
// 纯演奏参数。before、after 分别为谱面终点前后的制音秒数，support 是琴身补偿上限（dB）。
export type LeadContour = {
  softness: number
  before: number
  after: number
  support: number
  warmth?: number
  // 仅供示范制音。等距记录相对起音的目标衰减，原生侧扣除琴身自然衰减。
  damping?: Float32Array
  breath?: Breath
}
// 弓弦与管乐的采样接入点、换气和收声。entry 用录音秒数，其余时长用实际演奏秒数。
export const linePoints = 25
export type LeadLine = {
  entry: number
  attack: number
  before: number
  after: number
  endDb: number
  breath?: Breath
  // 音符内等距的音分和相对分贝，控制点数与原生 NS_LINE_POINTS 一致。
  motion?: Float32Array
}
export const sustainedTones: ReadonlySet<string> = new Set([
  'violin',
  'cello',
  'erhu',
  'flute',
  'dizi',
  'clarinet',
  'saxophone',
  'trumpet',
  'horn',
  'trombone',
  'organ',
])
export const struckTones: ReadonlySet<string> = new Set([
  'piano',
  'gentle',
  'normal',
  'firm',
  'epiano',
  'harp',
  'marimba',
  'vibraphone',
  'bass',
  'box',
  'guzheng',
  'acoustic',
  'electric',
])
export type Strike = {
  id: number
  tone: string
  midi: number
  at: number
  duration: number
  offset: number
  velocity: number
  leadRms?: number
  contour?: LeadContour
  line?: LeadLine
  touch?: number
  manual: boolean
  accompaniment?: boolean
  tail?: number
}
export type Command =
  | { type: 'strike'; note: Strike }
  | { type: 'release'; id: number }
  | { type: 'retime'; id: number; end: number; tail?: number }
  | { type: 'pedal'; down: boolean; depth?: number }
  | { type: 'gain'; value: number }
  | { type: 'backing'; at: number; from: number; until: number; vocalDemo?: boolean }
  | { type: 'stopBacking' | 'silence' | 'beginTake' }

export type Studio = {
  native: boolean
  takes: TakeAPI
  send: (event: Command) => void
  load: (samples: Uint8Array) => void
  time: () => number
  startWhole: (request: WholeRequest) => Promise<Scans | null>
  readWhole: (id: number, index: number) => Promise<Chunk | null>
  cancelWhole: (id: number) => void
  preview: (data: Preview) => Promise<Float32Array>
  phrasing: (beatUs: number, line: Int32Array) => Promise<Int32Array | null>
  setPiano: (name: Piano) => Promise<boolean>
  updateBank: (event: BankUpdate) => Promise<boolean>
  cancelPreview: () => void
  review: (input: ReviewTask) => Promise<Int32Array | null>
  cancelReview: (id: number) => void
  onInterrupt: (callback: (failed: boolean) => void) => () => void
}
