import { lineTiming } from './lineTiming'
import type { DemoEvent } from '../../library/score/phrasing'

type Span = { start: number; end: number }

// 连唱时同一个音符里也可能有多次发音。只取清晰的谷底和再起音，避免把颤音分成多个字。
function syllables(notes: DemoEvent[]) {
  const spans: Span[] = []
  for (const { start, seconds, expression } of notes) {
    let at = start
    if (expression && seconds >= 0.28) {
      const { levels, step } = expression
      const gap = Math.ceil(0.1 / step)
      for (let i = gap; i < levels.length - gap; i++) {
        if (levels[i]! > 0.52 || levels[i]! > levels[i - 1]! || levels[i]! >= levels[i + 1]!)
          continue
        if (Math.min(levels[i - gap]!, levels[i + gap]!) < levels[i]! + 0.3) continue
        spans.push({ start: at, end: start + i * step })
        at = start + (i + 1) * step
        i += gap - 1
      }
    }
    spans.push({ start: at, end: start + seconds })
  }
  return spans
}

// 纯文本没有绝对时间。长录音先排除远离主唱的低声部残留、前奏采样和尾音。
// 对动态范围窄、字少或仅一个短句的录音保留全部起音。
export function leadSection(notes: DemoEvent[]) {
  if (notes.length < 32 || notes.at(-1)!.start < 25) return notes
  const velocities = notes.map((n) => n.velocity).sort((a, b) => a - b)
  const gate = velocities[Math.floor(velocities.length * 0.8)]! * 0.86
  const main = notes.filter((n) => n.velocity >= gate && n.seconds >= 0.06)
  if (main.length < notes.length * 0.25) return notes
  let j = 0
  return notes.filter((n) => {
    while (j < main.length && main[j]!.start + main[j]!.seconds < n.start - 0.95) j++
    return j < main.length && main[j]!.start < n.start + n.seconds + 0.6
  })
}

// 同一段歌词重唱时，上一遍的行首可以帮助跨过新增的哼唱或伴唱。
// 需要多句的时间差一致，再检查本句的旋律有无重现。只选本次真实起音。
export function distributeLines(notes: DemoEvent[], sizes: number[], text: string[]) {
  const times = lineTiming(syllables(notes), sizes)
  if (!times || text.length < 8) return times
  const lines = text.map((s) => s.replace(/[\s\p{P}]/gu, ''))
  const previous = new Map<string, number>()
  const proposed = times.slice()
  for (let i = 0; i <= lines.length - 4; i++) {
    const id = lines.slice(i, i + 4).join('\n')
    const first = previous.get(id)
    previous.set(id, i)
    if (first === undefined || i - first < 4 || !lines[i]) continue
    let count = 4
    while (
      first + count < i &&
      i + count < lines.length &&
      lines[i + count] === lines[first + count]
    )
      count++
    const offsets = Array.from({ length: count }, (_, j) => times[i + j]! - times[first + j]!)
    offsets.sort((a, b) => a - b)
    const delay = offsets[count >> 1]!
    if (offsets.filter((v) => Math.abs(v - delay) < 0.2).length < Math.max(3, count * 0.55))
      continue
    for (let j = 0; j < count; j++) {
      const start = times[first + j]!
      const target = start + delay
      if (Math.abs(times[i + j]! - target) < 0.35) continue
      const candidate = notes.find((n) => Math.abs(n.start - target) <= 0.09)
      if (!candidate) continue
      const phrase = notes.filter((n) => n.start >= start && n.start < times[first + j + 1]!)
      let matches = 0
      let k = notes.indexOf(candidate)
      for (const n of phrase) {
        while (k < notes.length && notes[k]!.start < n.start + delay - 0.09) k++
        if (notes[k]?.midi === n.midi && notes[k]!.start <= n.start + delay + 0.09) {
          matches++
          k++
        }
      }
      if (matches >= Math.max(3, phrase.length / 2)) proposed[i + j] = candidate.start
    }
    i += count - 1
  }
  return proposed.every((at, i) => !i || at > proposed[i - 1]!) ? proposed : times
}

export function wordTiming(notes: DemoEvent[], count: number, at: number, end: number) {
  const spans: Span[] = []
  let duration = 0
  for (const span of syllables(notes)) {
    const start = Math.max(span.start, at),
      stop = Math.min(span.end, end)
    if (stop <= start) continue
    // 够唱完本句后的长间奏不参与匀速补字。
    if (spans.length && start - spans.at(-1)!.end > 1.15 && duration >= Math.min(2, count * 0.13))
      break
    spans.push({ start, end: stop })
    duration += stop - start
  }
  if (!spans.length) return
  const until = spans.at(-1)!.end
  const starts = Array.from({ length: count }, (_, i) => {
    if (!i) return at
    if (spans.length >= count) return spans[Math.floor((i * spans.length) / count)]!.start
    // 一音多字时，仅分配实际演唱时长，不跨过换气的空白去切字。
    let remaining = (duration * i) / count
    for (const span of spans) {
      if (remaining < span.end - span.start - 1e-7) return span.start + remaining
      remaining -= span.end - span.start
    }
    return until
  })
  return { starts, until }
}
