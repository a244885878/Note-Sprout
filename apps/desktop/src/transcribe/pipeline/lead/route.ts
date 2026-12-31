import type { Stems, vocalScore } from '../vocalScore'

export type LeadInput = {
  original: File
  audio: AudioBuffer
  backing: Blob
  stems: Stems
}
export type LeadEngine = (
  input: LeadInput,
  signal: AbortSignal,
) => Promise<ReturnType<typeof vocalScore>>

// 原有构建继续使用内置识谱线程。隔离试验包在编译期提供主唱引擎，
// 仅对已经分出人声的录音生效。不得通过运行时配置或曲目信息切换。
export const primary: LeadEngine | undefined = undefined
export const prepareLead: ((audio: AudioBuffer) => void) | undefined = undefined
