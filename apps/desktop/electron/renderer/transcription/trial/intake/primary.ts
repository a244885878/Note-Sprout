import type { LeadEngine } from '../../../../../src/transcribe/pipeline/lead/route'
import { buildSong } from '../../../../../src/importer/files/definition'
import { studio } from '../../../playback/audio'
import { fromDecoded } from '../../analysis/measure'
import { perform } from './perform'
export { prepareLead } from '../../analysis/polarity'

// 直接使用已分离声部与本次解码。试验渲染端以外的入口不调用此方法。
export const primary: LeadEngine = async ({ original, audio, backing, stems }, signal) => {
  signal.throwIfAborted()
  if (!studio()) throw new Error('需要本机音频引擎')
  const input = await fromDecoded(audio, backing, signal)
  const { layout, ...sheet } = await perform(input, original, signal, stems)
  if (!layout) throw new Error('未生成谱面')
  const result = { ...layout, ...sheet }
  // 仅在应用确实能构建演奏轨后交还结果。仍保有原分轨时才能安全回退。
  buildSong({ title: '检查', author: '作者未知', format: 'JSON', backing: true, sheet: result })
  return result
}
