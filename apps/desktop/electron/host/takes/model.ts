export { rate, blockFrames } from '../meter'
export type Snapshot = {
  mode: string
  tone: string
  speed: number
  pitch: number
  part: string
  position: number
  paused: boolean
  waiting: boolean
  guitar: boolean
  backing: boolean
}
export type Source = {
  name: string
  revision: string
  voiceRate?: number
  voiceOffsetMs?: number
  settings: Snapshot
}
export type Mark = { frame: number; settings: Snapshot }
export type Reason = 'saved' | 'interrupted' | 'storage' | 'overflow' | 'recovered' | 'damaged'
export type Work = {
  id: string
  name: string
  date: number
  frames: number
  bytes: number
  keys: number
  pedals: number
  pauses: number
  speeds: number
  lead: boolean
  band: boolean
  missingMedia?: boolean
  voice?: boolean
  voiceRate?: number
  reason: Reason
  mix?: Balance
  invalidMix?: boolean
}
export type TrackBlock = { lead: Float32Array; band: Float32Array; voice?: Float32Array }
export type Outcome = { id?: string; reason: Reason; frames: number }
export type MediaBlock = { voice?: boolean; at: number; samples: Float32Array }
export type Alignment = { offsetMs: number; driftMs: number }
export type Balance = { levels: number[]; alignment?: Alignment }
export type Mix = Balance & { id: string }
export type WaveInfo = { frames: number; peak: number; gain: number; bytes: number }
export type ExportResult =
  { status: 'saved'; info: WaveInfo } | { status: 'cancelled' | 'storage' | 'failed' | 'silent' }
export type TakeAPI = {
  saveMix(input: Mix): Promise<boolean>
  saveWave(input: Mix): Promise<ExportResult>
  cancelWave(): void
  onProgress(callback: (percent: number) => void): () => void
  armMicrophone(): Promise<boolean>
  releaseMicrophone(): void
  lostInput(): void
  media(block: MediaBlock | null): void
  start(input: Source): Promise<boolean>
  mark(value: Snapshot): void
  stop(): Promise<Outcome | null>
  list(): Promise<Work[] | null>
  read(id: string, index: number, alignment?: Alignment): Promise<TrackBlock | null>
  remove(id: string): Promise<boolean>
  onEnd(callback: (info: Outcome) => void): () => void
}
const finite = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi
const label = (s: string, n: number) =>
  typeof s === 'string' && s.length > 0 && s.length <= n && !/[\p{Cc}]/u.test(s)

// 只复制已知字段，拒绝自定义路径或无上限的附加数据。
export function snapshot(x: Snapshot): Snapshot | null {
  if (
    !x ||
    !label(x.mode, 20) ||
    !label(x.tone, 40) ||
    !label(x.part, 24) ||
    !finite(x.speed, 0.1, 8) ||
    !finite(x.pitch, -127, 127) ||
    !Number.isSafeInteger(x.position) ||
    !finite(x.position, -1, 1000000) ||
    [x.paused, x.waiting, x.guitar, x.backing].some((v) => typeof v !== 'boolean')
  )
    return null
  const { mode, tone, part, speed, pitch, position, paused, waiting, guitar, backing } = x
  return { mode, tone, part, speed, pitch, position, paused, waiting, guitar, backing }
}
export function source(x: Source): Source | null {
  const settings = snapshot(x?.settings)
  if (!settings || !label(x.name, 120) || !label(x.revision, 64)) return null
  const voiceRate = x.voiceRate
  if (
    voiceRate !== undefined &&
    (!Number.isSafeInteger(voiceRate) || !finite(voiceRate, 8000, 384000))
  )
    return null
  const voiceOffsetMs = x.voiceOffsetMs
  if (
    voiceOffsetMs !== undefined &&
    (!voiceRate || !Number.isInteger(voiceOffsetMs) || !finite(voiceOffsetMs, -400, 0))
  )
    return null
  return {
    name: x.name,
    revision: x.revision,
    settings,
    voiceRate,
    ...(voiceOffsetMs !== undefined ? { voiceOffsetMs } : {}),
  }
}
