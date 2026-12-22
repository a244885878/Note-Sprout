import type { DemoEvent } from '../library/phrasing'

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

export function distributeLines(notes: DemoEvent[], sizes: number[]) {
  const spans = syllables(leadSection(notes))
  if (spans.length < sizes.length) return
  const total = sizes.reduce((sum, n) => sum + n, 0)
  let used = 0,
    last = 0
  return sizes.map((n, index) => {
    const estimate = (used / total) * spans.length
    used += n
    if (!index) return spans[0]!.start
    const left = Math.min(
      spans.length - sizes.length + index,
      Math.max(last + 1, Math.floor(estimate - 3)),
    )
    const right = Math.min(spans.length - sizes.length + index, Math.ceil(estimate + 3))
    let best = -Infinity
    last = left
    for (let i = left; i <= right; i++) {
      const pause = spans[i]!.start - spans[i - 1]!.end
      const merit = Math.min(0.55, pause) - 0.1 * Math.abs(i - estimate)
      if (merit > best) {
        last = i
        best = merit
      }
    }
    return spans[last]!.start
  })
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
