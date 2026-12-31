import type { Definition } from '../../../../src/importer/files/definition'
import { importKey } from '../../../../src/importer/files/fileKey'
import { calibrate, canEnhance as fresh } from '../../../../src/importer/enhance/native'
import { measuredCurve } from '../../../../src/importer/vocal/vocalTurns'
import { readExpression } from '../../../../src/library/score/expression'
import { readPhrasing } from '../../../../src/library/score/phrasing'
import { reviewedSections } from '../../../../src/transcribe/arrangement/melodyGrid'
import { studio } from '../../playback/audio'
import { pairedChannels } from '../analysis/measure'
import { sampleRate } from '../engine/input'
import { measurePair } from './pair'
import { run } from './run'

type Draft = Extract<Definition, { format: 'JSON' }>

// 仅由隔离验收构建的 reviewImport 引用。曲库重开、成品和用户手改不走此入口。
export function canEnhance(data: Definition): data is Draft {
  return fresh(data) && data.sheet.melodyVersion == null && data.sheet.nativeKey == null
}

export async function enhanceHere(
  data: Definition,
  original: Blob,
  backing: Blob,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!canEnhance(data) || !studio()) throw new Error('仅支持本机新分轨的自动人声谱')
  const input = await pairedChannels(original, backing, signal)
  signal.throwIfAborted()
  const recording = await measurePair(input.mix, input.pcm, signal)
  signal.throwIfAborted()
  const { notes, curves, pcm, samples } = await run({ recording, samples: input.samples }, signal)
  signal.throwIfAborted()
  const phrasing = readPhrasing(notes, pcm.length / sampleRate)
  if (!phrasing || curves.length !== phrasing.length || samples.byteLength !== pcm.length * 4)
    throw new Error('试验谱不完整')
  const expression = await calibrate(phrasing, curves, pcm.buffer as ArrayBuffer, samples, signal)
  signal.throwIfAborted()
  if (
    expression.length !== phrasing.length ||
    !phrasing.every(([a, b], i) => measuredCurve(readExpression(expression[i], b - a)))
  )
    throw new Error('主声演奏校准不完整')

  // 原文件仍独立按内容判重。主动另存的版本标识只取决于本次输入和实际交付结果。
  const source = await importKey(original, signal)
  const nativeKey = await importKey(
    new Blob([JSON.stringify([source, 'joint-1', phrasing, expression])]),
    signal,
  )
  signal.throwIfAborted()
  return {
    data: {
      ...data,
      sheet: {
        ...data.sheet,
        nativeVersion: 1,
        performanceVersion: 6,
        melodyVersion: 5,
        nativeKey,
        phrasing,
        expression,
        sections: reviewedSections(data.sheet, phrasing),
      },
    },
  }
}
