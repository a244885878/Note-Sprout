import type { Stems } from '../../../../../src/transcribe/pipeline/vocalScore'
import type { pairedChannels } from '../../analysis/measure'
import { importKey } from '../../../../../src/importer/files/fileKey'
import { calibrate } from '../../../../../src/importer/enhance/native'
import { measuredCurve } from '../../../../../src/importer/vocal/vocalTurns'
import { readExpression } from '../../../../../src/library/score/expression'
import { readPhrasing } from '../../../../../src/library/score/phrasing'
import { sampleRate } from '../../engine/input'
import { measurePair } from '../pair'
import { run } from '../run'

export async function perform(
  input: Awaited<ReturnType<typeof pairedChannels>>,
  original: Blob,
  signal: AbortSignal,
  stems?: Stems,
) {
  signal.throwIfAborted()
  const recording = await measurePair(input.mix, input.pcm, signal)
  signal.throwIfAborted()
  // 按值复制四份低采样率声部，保留原缓冲给失败回退。大体积双路测量只移交一次。
  const { notes, curves, pcm, samples, layout } = await run(
    { recording, samples: input.samples, stems },
    signal,
  )
  signal.throwIfAborted()
  const phrasing = readPhrasing(notes, pcm.length / sampleRate)
  if (!phrasing || curves.length !== phrasing.length || samples.byteLength !== pcm.length * 4)
    throw new Error('试验谱不完整')
  const calibrated = await calibrate(phrasing, curves, pcm.buffer as ArrayBuffer, samples, signal)
  signal.throwIfAborted()
  if (calibrated.length !== phrasing.length) throw new Error('主声演奏校准不完整')
  const expression = phrasing.map(([a, b], i) => {
    const row = readExpression(calibrated[i], b - a)
    if (!measuredCurve(row)) throw new Error('主声演奏曲线不完整')
    return row
  })
  // 原文件仍独立按内容判重。主动另存的版本标识只取决于本次输入和实际交付结果。
  const source = await importKey(original, signal)
  const nativeKey = await importKey(
    new Blob([JSON.stringify([source, 'joint-1', phrasing, expression])]),
    signal,
  )
  signal.throwIfAborted()

  return {
    nativeVersion: 1,
    performanceVersion: 6,
    melodyVersion: 5,
    nativeKey,
    phrasing,
    expression,
    layout,
  }
}
