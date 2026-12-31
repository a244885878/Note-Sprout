import { keyboardMap, pianoKeys, minOctave, maxOctave, octaveSpan } from '@notesprout/music-theory'
import { fits } from '../demo/fingering'
import type { Song } from '../../library/catalog/catalog'
import type { ScoreData } from '../../library/score/score'
import { toneLabels, type Tone } from './timbres'

const ranges = Array.from({ length: maxOctave - minOctave + 1 }, (_, i) => {
  const octave = i + minOctave
  const keys = keyboardMap(octave)
  const low = keys[0]!,
    high = keys.at(-1)!
  return { octave, low: low.midi, high: high.midi, label: low.note + ' – ' + high.note }
})

export function registerLabel(register: number) {
  if (register === 0) return '原音高'
  const amount = Math.abs(register)
  return (register < 0 ? '低' : '高') + (amount === 1 ? '' : ' ' + amount + ' 个') + '八度'
}

export function recommend(
  notes: readonly { midi: number; seconds: number }[],
  chords = false,
  singing = false,
  register = 0,
  preset?: Song['preset'],
) {
  // 按实际发声时长选取最常用的音区。覆盖率相同时让主要音符尽量靠近键盘中央。
  let duration = 0,
    pitch = 0,
    held = 0,
    fast = 0
  const spans = new Float64Array(109)
  for (const note of notes) {
    spans[note.midi] = spans[note.midi]! + note.seconds
    duration += note.seconds
    pitch += note.midi * note.seconds
    if (note.seconds >= 0.42) held += note.seconds
    if (note.seconds < 0.18) fast++
  }
  const center = duration ? pitch / duration : 60
  let best = ranges[-minOctave]!,
    bestScore = -Infinity
  for (const range of ranges) {
    let covered = 0
    for (const n of notes) if (n.midi >= range.low && n.midi <= range.high) covered += n.seconds
    const score =
      covered / Math.max(duration, 0.001) - Math.abs((range.low + range.high) / 2 - center) * 0.001
    if (score > bestScore) {
      best = range
      bestScore = score
    }
  }
  // 按时长去掉两端偶发的短促杂音，实际旋律音域与物理键盘覆盖范围分别展示。
  function percentile(q: number) {
    let left = duration * q
    const index = spans.findIndex((n) => (left -= n) <= 0)
    return pianoKeys[index - 21]?.note ?? 'C4'
  }
  const low = percentile(0.05),
    high = percentile(0.95)
  const melody = low === high ? low : low + '–' + high
  function pick(tone: Tone, reason: string, range = best) {
    return {
      tone,
      reason,
      melody,
      register,
      octave: range.octave,
      range: range.label,
      label: toneLabels[tone] + ' · ' + registerLabel(register) + ' · ' + range.label,
    }
  }
  if (preset === 'fingerstyle') {
    // 《晴天》默认映射 C4–E6，保留原音高和实测常用音域。低音沿用谱面换区。
    return pick(
      'acoustic',
      '民谣吉他拨弦清晰，前奏的分解和弦粒粒分明，指弹时也容易听清旋律和低音。',
      ranges[1 - minOctave]!,
    )
  }
  if (chords) return pick('acoustic', '分解和弦适合清晰的拨弦声，能为歌声留出空间。')
  if (!singing && fast > notes.length * 0.52)
    return pick('epiano', '短音多，电钢琴起音快，连续的音更容易听清。')
  // 同一首歌可有长尾音和密集的字头。按整段旋律的起音密度选吹奏乐器，
  // 避免几处长音把人声一概归到起音较慢的弦乐。
  if (singing && duration && notes.length / duration > 2 && center < 69) {
    if (center < 55) return pick('clarinet', '低声部换音密集，单簧管能把短音和气口交代清楚。')
    return pick('saxophone', '人声以中音区为主，换音较密，萨克斯能跟随咬字、滑音和换气。')
  }
  if (held > duration * 0.45) {
    if (center < 58) return pick('cello', '中低音的长音多，大提琴能延续低声部的线条。')
    if (center >= 71) return pick('flute', '高音区的长音多，长笛的持续音比较轻盈。')
    return pick('violin', '长音较多，小提琴的延音和轻微颤音适合连贯的旋律。')
  }
  if (center < 57) return pick('clarinet', '旋律集中在中低音区，单簧管起音清晰，也能保持延音。')
  if (center >= 69) return pick('flute', '旋律偏高，长笛在这个音区清晰柔和。')
  return pick('saxophone', '中音区的旋律有长有短，萨克斯能兼顾起音和延音。')
}

export function recommendScore(score: ScoreData, chords = false, preset?: Song['preset']) {
  const notes =
    score.demo ??
    score.notes.filter((n) => !n.rest).map((n) => ({ midi: n.key.midi, seconds: n.seconds }))
  // 保持正常人声原调。只有整体过低或过高的器乐谱才移入更易听清的音域。
  const seconds = notes.reduce((sum, n) => sum + n.seconds, 0)
  const center = notes.reduce((sum, n) => sum + n.seconds * n.midi, 0) / seconds
  const shift = preset || chords || score.demo ? 0 : center < 40 ? 1 : center > 88 ? -1 : 0
  const register = shift && fits(score, shift) ? shift : 0
  return recommend(
    register ? notes.map((n) => ({ ...n, midi: n.midi + register * 12 })) : notes,
    chords,
    !!score.demo && !score.instrumental,
    register,
    preset,
  )
}

export type Recommendation = ReturnType<typeof recommend>
export type RangeChoice = { octave: number; register?: number; semitones?: number }
const storageKey = (id: string) => 'notesprout.instrument.' + id
export function readChoice(id: string): RangeChoice | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null') as RangeChoice | null
    // 忽略旧版保存的音色，避免切歌带回之前的乐器。
    if (
      data &&
      (data.semitones === undefined ||
        (Number.isInteger(data.semitones) && Math.abs(data.semitones) < 12)) &&
      (data.register === undefined ||
        (Number.isInteger(data.register) && Math.abs(data.register) <= octaveSpan)) &&
      ranges.some((r) => r.octave === data.octave)
    )
      return {
        octave: data.octave,
        register: data.register,
        ...(data.semitones ? { semitones: data.semitones } : {}),
      }
  } catch {
    /* 存储不可用时自动匹配当前乐谱。 */
  }
}

export function saveChoice(id: string, value?: RangeChoice) {
  try {
    if (value) localStorage.setItem(storageKey(id), JSON.stringify(value))
    else localStorage.removeItem(storageKey(id))
  } catch {
    /* 隐私模式下本次选择仍然生效。 */
  }
}
