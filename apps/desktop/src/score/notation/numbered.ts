import { slotsPerBar, type ScoreData } from '../../library/score/score'

type Note = ScoreData['notes'][number]
export type Notation = 'staff' | 'numbered'

// 固定唱名 1=C。按实际音高标八度，不能用五线谱折回谱表后的 degree。
const degrees = [1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7]
export function numberedPitch(midi: number) {
  return { digit: degrees[midi % 12]!, octave: Math.floor(midi / 12) - 5 }
}

// 一拍为四个十六分单位。采用附点、增时线和减时线，零散的尾音用连线相接。
// 小节内的延长、跨线和休止都不创建新的按键事件。
export function rhythmMarks(ticks: number, rest: boolean) {
  const marks = []
  for (let left = ticks; left > 0;) {
    const first = left === ticks
    const dotted = left === 1.5 || left === 3 || (first && !rest && left % 4 === 2 && left >= 6)
    const length = dotted ? Math.min(6, left) : left >= 4 ? 4 : left >= 2 ? 2 : left
    const dash = !rest && !first && length === 4
    const lines =
      length < 1 ? 2 - Math.floor(Math.log2(length)) : length < 2 ? 2 : length < 4 ? 1 : 0
    marks.push({ length, lines, dash, dotted, tie: !rest && !first && !dash })
    left -= length
  }
  return marks
}

// 只量化简谱的显示边界，保证每小节时值之和是四拍。极短换气沿用五线谱
// 的省略规则。原始秒数、事件索引、按键和播放位置仍取自同一份演奏谱。
export function numberedBar(bar: Note[]) {
  const shown = bar.filter((n) => !n.rest || n.duration >= 0.48)
  const total = slotsPerBar * 2
  const step = 1 / 2 ** Math.max(0, Math.ceil(Math.log2(shown.length / total)))
  let tick = 0
  const events = shown.map((note, i) => {
    const next = shown[i + 1]
    const remaining = shown.length - i - 1
    const boundary = next ? Math.round((next.offset * 2) / step) * step : total
    const end = Math.max(tick + step, Math.min(total - remaining * step, boundary))
    const marks = rhythmMarks(end - tick, note.rest)
    tick = end
    return { note, marks }
  })
  // 短音留足数字、升号及键位提示的宽度。每个延长拍与休止拍也占一个位置。
  const weight = (length: number) => 1 + length / 4
  const sum = events.flatMap((e) => e.marks).reduce((v, m) => v + weight(m.length), 0)
  let left = 5
  let beat = 0
  return events.map(({ note, marks }) => {
    const from = left
    const symbols = marks.map((mark) => {
      const width = (237 * weight(mark.length)) / sum
      const x = left + width / 2
      left += width
      const start = beat
      beat += mark.length / 4
      return { ...mark, x, width, start }
    })
    return { ...note, figure: { symbols, from, width: left - from, x: symbols[0]!.x } }
  })
}

export type PrintedNote = Note & { figure?: ReturnType<typeof numberedBar>[number]['figure'] }
