import {
  keys,
  lowestKey,
  sampleRate,
  type Frames,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { validate, type Note } from '../../alignment.ts'
import { observedSpans, type Excerpt } from '../../window.ts'
import { ratio } from './transfer.ts'

function median(first: number, until: number, read: (i: number) => number) {
  const values: number[] = []
  for (let i = first; i < until; i++) {
    const x = read(i)
    if (x > 0) values.push(x)
  }
  if (!values.length) return undefined
  values.sort((a, b) => a - b)
  const m = Math.floor(values.length / 2)
  return values.length % 2 === 1 ? values[m]! : (values[m - 1]! + values[m]!) / 2
}

function strongest(f: Frames, first: number, until: number) {
  const scores = new Float64Array(keys)
  for (let i = first; i < until; i++)
    for (let k = 0; k < keys; k++) scores[k] = scores[k]! + f.polyphony[i * keys + k]!
  const top = Math.max(...scores)
  if (!top || scores.indexOf(top) !== scores.lastIndexOf(top)) return undefined
  return lowestKey + scores.indexOf(top)
}

// 仅用参照时段选取观察范围，不向测量或识别器传入目标音高。
// 两种速度均直接读取各自的原生时钟，避免把网格映射引入测量层。
function observe(f: Frames, span: Note, rate: number) {
  const [a, b] = span
  const start = ((4 * a + b) * rate) / 5
  const end = ((a + 4 * b) * rate) / 5
  const slice = (dt: number, count: number): [number, number] => [
    Math.ceil(start / dt),
    Math.min(count, Math.ceil(end / dt)),
  ]
  const swift = median(...slice(16, f.swift.length / 2), (i) => f.swift[2 * i]!)
  const world = median(...slice(5, f.world.length), (i) => f.world[i]! / 100)
  const basic = strongest(f, ...slice(256000 / sampleRate, f.polyphony.length / (2 * keys)))
  const shift = 12 * Math.log2(rate)
  const restore = (v: number | undefined) => (v == null ? undefined : Math.round(v + shift))
  return { swift: restore(swift), world: restore(world), basic: restore(basic) }
}
function counts() {
  return { both: 0, originalOnly: 0, slowOnly: 0, neither: 0, noOriginal: 0, noSlow: 0 }
}

export function pitchCheck(original: Frames, slow: Frames, reference: Note[], sections: Excerpt[]) {
  validate(reference)
  const spans = observedSpans(sections)
  const byModel = { swift: counts(), world: counts(), basic: counts() }
  let expected = 0
  for (const event of reference) {
    if (!spans.some((s) => s.start <= event[0] && event[1] <= s.end)) continue
    expected++
    const a = observe(original, event, 1),
      b = observe(slow, event, ratio)
    for (const name of ['swift', 'world', 'basic'] as const) {
      const row = byModel[name]
      if (a[name] == null) row.noOriginal++
      if (b[name] == null) row.noSlow++
      if (a[name] === event[2]) {
        if (b[name] === event[2]) row.both++
        else row.originalOnly++
      } else if (b[name] === event[2]) row.slowOnly++
      else row.neither++
    }
  }
  return { expected, byModel }
}
