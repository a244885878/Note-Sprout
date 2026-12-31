import type { Definition } from '../../../src/importer/files/definition'
import { enhancedKey, fileKey } from '../../../src/importer/files/fileKey'
import { readExpression } from '../../../src/library/score/expression'
import { readPhrasing } from '../../../src/library/score/phrasing'
import { measuredCurve } from '../../../src/importer/vocal/vocalTurns'
import {
  automatic,
  calibrate,
  canReviewPerformance as basicReview,
  enhanceHere as initialScore,
} from '../../../src/importer/enhance/native'
import { maxAudioSeconds } from '../../../src/transcribe/pipeline/audio'
import { reviewedSections } from '../../../src/transcribe/arrangement/melodyGrid'
import { studio } from '../playback/audio'
import { traceVoice } from './trace'
import { channels, measureSong } from './analysis/measure'
import { expressions } from './curves'
import { shortContacts } from './phrase/rapid/contacts'

export {
  applyResult,
  canEnhance,
  makeTask,
  nativeDownloads,
} from '../../../src/importer/enhance/native'

type Automatic = Extract<Definition, { format: 'JSON' }>

// 仅对确实有原录音的本机自动谱进行复核。导入成品、手改副本和单独
// 配对的 JSON 都有谱内标题，不能套用这条路径。旧曲仍只作内存恢复。
export function canReviewPerformance(data: Definition): data is Automatic {
  if (!automatic(data) || data.sheet.melodyVersion != null) return false
  if (data.sheet.performanceVersion !== 6) return basicReview(data)
  if (!enhancedKey(data)) return false
  const notes = readPhrasing(data.sheet.phrasing, maxAudioSeconds)
  const curves = data.sheet.expression as unknown[]
  return !!notes && notes.every(([a, b], i) => measuredCurve(readExpression(curves[i], b - a)))
}

export async function enhanceHere(
  data: Definition,
  original: Blob,
  backing: Blob,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!canReviewPerformance(data)) throw new Error('仅支持自动识别的人声谱。')
  const initial = basicReview(data)
    ? await initialScore(data, original, backing, signal)
    : undefined
  const base = initial?.data ?? data
  if (!studio() && initial) return initial
  const { pcm, side, samples } = await channels(original, backing, signal)
  signal.throwIfAborted()
  const source = readPhrasing(base.sheet.phrasing, pcm.length / 22050)!
  const curves = base.sheet.expression as unknown[]
  const measured = await measureSong(pcm, side, source, signal)
  const result = traceVoice(measured, source)
  // 只有单路音高时留在原有的可重试流程。不能将无法判断标记成已复核。
  if (!result.verified) throw new Error('没有足够的清晰人声')
  const notes = readPhrasing(result.notes, pcm.length / 22050)!
  const old = new Map(source.map((n) => [n[0], n]))
  let touchChanges = 0,
    pitchChanges = 0
  for (const [a, b, k, v] of notes) {
    const prev = old.get(a)
    if (!prev || prev[1] !== b || prev[3] !== v) touchChanges++
    if (prev && prev[2] !== k) pitchChanges++
    old.delete(a)
  }
  touchChanges += old.size
  const changed = !!(touchChanges || pitchChanges)
  const measuredCurves = changed
    ? expressions(source, curves, notes, pcm, samples, result.voice)
    : curves
  const { curves: phrased, contacts } = shortContacts(result.voice, notes, measuredCurves)
  const expression =
    changed || contacts.length
      ? await calibrate(notes, phrased, pcm.buffer, samples, signal)
      : curves
  signal.throwIfAborted()
  const sections = changed ? reviewedSections(base.sheet, notes) : base.sheet.sections
  // 主动另存时要区分仅衔接有变化的版本。没有新增实测值时沿用
  // 旧摘要，同一原音的常规导入仍按文件内容判重。
  const identity: unknown[] = [base.sheet.nativeKey, 'voice-1', notes]
  if (contacts.length) identity.push(contacts)
  const nativeKey = await fileKey(new Blob([JSON.stringify(identity)]), signal)
  return {
    data: {
      ...base,
      sheet: {
        ...base.sheet,
        nativeVersion: 1,
        performanceVersion: 6,
        melodyVersion: 4,
        nativeKey,
        phrasing: notes,
        expression,
        sections,
      },
    },
    touchChanges: touchChanges + (initial?.touchChanges ?? 0),
    pitchChanges: pitchChanges + (initial?.pitchChanges ?? 0),
  }
}
