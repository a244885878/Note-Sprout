import type { Definition } from '../../../../src/importer/files/definition'
import { reviewedSections } from '../../../../src/transcribe/arrangement/melodyGrid'
import { studio } from '../../playback/audio'
import { pairedChannels } from '../analysis/measure'
import { canEnhance as fresh } from '../../../../src/importer/enhance/native'
import { perform } from './intake/perform'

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
  const result = await perform(input, original, signal)
  const { nativeVersion, performanceVersion, melodyVersion, nativeKey, phrasing, expression } =
    result
  return {
    data: {
      ...data,
      sheet: {
        ...data.sheet,
        nativeVersion,
        performanceVersion,
        melodyVersion,
        nativeKey,
        phrasing,
        expression,
        sections: reviewedSections(data.sheet, phrasing),
      },
    },
  }
}
