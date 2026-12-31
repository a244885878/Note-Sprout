import { readPhrasing } from '../../../../src/library/score/phrasing'
import { measure } from '../analysis/frames'
import { expressions } from '../curves'
import { sampleRate, type Recording } from '../engine/input'
import { transcribe } from '../engine/transcribe'
import { shortContacts } from '../phrase/rapid/contacts'
import type { Stems } from '../../../../src/transcribe/pipeline/vocalScore'
import { layout } from './intake/layout'

export type Input = { recording: Recording; samples: DataView; stems?: Stems }

export function prepare({ recording, samples, stems }: Input) {
  const voice = recording.vocal.frames
  if (samples.byteLength !== voice.pcm.length * 4) throw new Error('伴奏与测量不匹配')
  const result = transcribe(recording)
  if (!result.verified) throw new Error('没有足够的双路人声证据')
  const notes = readPhrasing(result.notes, voice.pcm.length / sampleRate)!
  // 定谱后再测量表情。滑音和强弱只进入演奏曲线，不重新决定按哪些键。
  const measured = measure(voice)
  const fresh = expressions([], [], notes, voice.pcm, samples, measured)
  const { curves } = shortContacts(measured, notes, fresh)
  return {
    notes,
    curves,
    pcm: voice.pcm,
    samples,
    layout: stems ? layout(stems, notes, voice.pcm.length) : undefined,
  }
}
export type Output = ReturnType<typeof prepare>
