import { buildSong, type Definition } from '../files/definition'
import { canEnhance, enhanceHere } from './native'
import { prepareGrand, usesGrand } from '../../piano/sound/grand'
import type { ReviewProgress } from '../files/audioModes'
import { rebuildVoice } from '../../transcribe/pipeline/restore'
import { primary } from '../../transcribe/pipeline/lead/route'

export function reviewNotice(data: Definition) {
  return data.format === 'JSON' && data.sheet.vocalAnalysis === 'periodic'
    ? '人声已分轨，音高分析未完成。可先使用基础谱，重试时无需重新分轨。'
    : '人声已分轨，旋律复核未完成。可先使用当前曲谱，重试时无需重新分轨。'
}

type Retry = { voice?: Awaited<ReturnType<typeof rebuildVoice>> }
type Progress = (step: ReviewProgress) => void

// 在这一次导入内保留已经恢复的音高。后续采样或复核中断时，用户仍可编辑原稿。
export function createReviewRetry(data: Definition, file: File, backing: Blob | undefined) {
  const retry: Retry = {}
  return (signal: AbortSignal, progress: Progress) =>
    reviewImport(data, file, backing, signal, progress, retry)
}

// 先保留可用的分轨结果。用户取消要结束整个导入，复核失败才退回普通谱。
export async function reviewImport(
  data: Definition,
  file: File,
  backing: Blob | undefined,
  signal: AbortSignal,
  onReview: Progress,
  retry?: Retry,
) {
  signal.throwIfAborted()
  const preview = (score: Definition) => buildSong({ ...score, author: score.author || '作者未知' })
  const original = { data, preview: preview(data) }
  if (!backing) return original
  const basic =
    original.preview.legacyVoice &&
    data.format === 'JSON' &&
    data.sheet.vocalAnalysis === 'periodic' &&
    !data.sheet.performanceVersion
  if (!basic && !canEnhance(data)) return original
  const fallback = { ...original, fallback: true }
  // 分轨后已尝试过首选引擎，能走到这里的自动初稿仅供回退。等用户明确重试。
  if (primary && !retry) return fallback
  try {
    let lead = original.preview.solo
    if (basic) {
      // 缺少基频时先交付可用的初稿。只在用户主动重试时重新分析人声。
      if (!retry) return fallback
      if (!retry.voice) {
        onReview('pitch')
        const restored = await rebuildVoice(original.preview, file, backing, signal, (pitch) => {
          onReview(pitch ? { pitch } : 'pitch')
        })
        signal.throwIfAborted()
        if (!restored) return fallback
        retry.voice = restored
      }
      data = { ...retry.voice.data, author: data.author }
      lead = retry.voice.score.solo
    }
    if (usesGrand(lead.demo)) {
      const start = performance.now()
      const ready = await prepareGrand(signal, {
        waitForDownload: true,
        onProgress: (received, total) => {
          if (received < total && performance.now() - start > 500)
            onReview({ piano: { received, total } })
        },
      })
      signal.throwIfAborted()
      if (!ready) return fallback
    }
    onReview('review')
    const result = await enhanceHere(data, file, backing, signal)
    signal.throwIfAborted()
    return { data: result.data, preview: preview(result.data) }
  } catch {
    signal.throwIfAborted()
    return fallback
  }
}
