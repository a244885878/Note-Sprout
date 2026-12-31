import { readExpression, type Expression } from '../../library/score/expression'
import type { Phrasing } from '../../library/score/phrasing'
import { frames, median, mid, spread } from './sungFrames'

type Note = Phrasing[number]
type VocalCurve = Expression & { brightness: number[]; backingDb: number }
type Boundary = 'glide' | 'late' | 'rise' | 'quiet' | 'inside'
type Candidate = { left: VocalCurve; right: VocalCurve; kind: Boundary }

export function measuredCurve(curve: Expression | undefined): curve is VocalCurve {
  return curve?.step === 0.01 && !!curve.brightness && curve.backingDb != null
}

// 先从自动谱筛出几种可疑的切分。step 是一个八分音符的毫秒数。
// 不对没有原始亮度和伴奏测量值的手改、降采样或器乐谱补音。
function candidate(
  notes: Phrasing,
  i: number,
  step: number,
  curves: unknown[],
): Candidate | undefined {
  const [a, b, k] = notes[i]!
  const next = notes[i + 1]
  if (!next || k < 40 || k > 78 || next[2] < 40 || next[2] > 78) return
  const [c, d, l] = next
  const span = c - a,
    length = b - a,
    gap = c - b
  const glide =
    l === k + 1 &&
    gap < 20 &&
    span >= 85 &&
    span <= Math.min(195, 0.97 * step) &&
    d - c >= Math.max(175, 1.2 * span)
  if (!glide && (Math.abs(span - 2 * step) > 0.27 * step || Math.abs(l - k) > 4)) return
  const left = readExpression(curves[i], length)
  const right = readExpression(curves[i + 1], d - c)
  if (!measuredCurve(left) || !measuredCurve(right)) return
  if (glide) {
    if ((left.pianoDipDb ?? 0) >= 2.5) return
    const after = notes[i + 2]
    // 接近两拍的句末长音也可能含第二个字，不能只凭滑入合成一键。
    const end = (!after || after[0] - d > step) && Math.abs(d - a - 4 * step) < 0.45 * step
    return { left, right, kind: end ? 'late' : 'glide' }
  }
  // 一拍的持续音，亮度在半拍处突然改变。
  if (length > 1.65 * step && gap < 55 && left.brightness.length >= 25) {
    const j = Math.round(step / 10)
    const before = median(left.brightness.slice(j - 8, j - 2))
    const after = median(left.brightness.slice(j + 2, j + 8))
    if (after - before > 20) return { left, right, kind: 'rise' }
  }
  // 两次相近的落键之间，中间有空档或后半段明显唱低。慢句的收尾保留。
  if (Math.abs(l - k) > 1 || step > 255 || step < 145) return
  if (length > 0.62 * step && length < 1.25 * step && gap > 0.69 * step && k === l)
    return { left, right, kind: 'quiet' }
  if (length > 1.52 * step && gap < 40) {
    const n = left.cents.filter(
      (z, j) => j * 10 > 0.92 * step && left.levels[j]! > 0.57 && z + 100 * (k - l) < -150,
    ).length
    if (n >= 4) return { left, right, kind: 'inside' }
  }
}

export function checkVocalTurns(notes: Phrasing, curves: unknown[], bpm: unknown) {
  if (typeof bpm !== 'number' || !(bpm >= 60 && bpm <= 220)) return false
  return notes.some((_, i) => !!candidate(notes, i, 30000 / bpm, curves))
}

// 快速靠向上方半音：只认音高连续移动、音色与能量都平稳的同一元音。
function glideStart(pcm: DataView, [a, , k]: Note, [c, d, l]: Note, kind: Boundary) {
  const x = frames(pcm, Math.max(a + 35, c - 85), c + 90, l)
  if (
    x.some(
      (f, i) =>
        f.clarity < 0.7 || f.level < -36 || (i > 0 && Math.abs(f.pitch - x[i - 1]!.pitch) > 0.55),
    )
  )
    return
  const p = mid(x.slice(0, 4), 'pitch'),
    r = mid(x.slice(-5), 'pitch')
  if (
    Math.abs(p - k) > 0.57 ||
    Math.abs(r - l) > 0.45 ||
    r - p < 0.7 ||
    spread(x, 'color') > 4 ||
    spread(x, 'level') > 3.8
  )
    return
  // 40 ms 分析窗也能把突变抹成很短的过渡。实际滑音要在两音之间停留足够久。
  if (x.slice(4).some((f, i) => f.pitch - x[i]!.pitch > 0.76 * (r - p))) return
  if (kind === 'glide') return { at: a, key: l }
  const target = Math.round((a + d) / 2)
  const area = frames(pcm, target - 105, target + 106, l)
  if (area.some((z) => z.clarity < 0.83 || Math.abs(z.pitch - l) > 0.65)) return
  const dip = area.slice(6, 14).reduce((u, j) => (u.level < j.level ? u : j))
  const base = Math.min(mid(area.slice(0, 5), 'level'), mid(area.slice(-5), 'level'))
  if (base - dip.level < 3 || base < -33) return
  return { at: dip.at + 20, key: l }
}

function brightAttack(pcm: DataView, target: number, k: number) {
  const x = frames(pcm, target - 95, target + 100, k)
  if (x.some((f) => f.clarity < 0.9 || Math.abs(f.pitch - k) > 0.75 || f.level < -33)) return
  const left = x.slice(0, 6),
    right = x.slice(-6)
  if (
    mid(right, 'color') - mid(left, 'color') < 8 ||
    spread(x, 'level') > 3.6 ||
    Math.abs(mid(left, 'pitch') - mid(right, 'pitch')) > 0.48
  )
    return
  let at = target,
    change = 0
  for (let j = 7; j < 14; j++) {
    const rise = x[j + 1]!.color - x[j - 1]!.color
    if (rise > change) {
      change = rise
      at = x[j]!.at
    }
  }
  if (change > 4.5) return { at, key: k }
}

// 原曲中间有第二次发声时才补弹。前后都要有至少 50 ms 可信周期，
// 且音量在局部最低点后重新上升。单调滑落、齿音和长休止保留原状。
function lowAttack(pcm: DataView, target: number, b: number, c: number, l: number, quiet: boolean) {
  const x = frames(pcm, target - 95, quiet ? c - 15 : target + 130, l)
  const first = x.slice(0, quiet ? 5 : 8)
  const tail = quiet ? x.slice(16).filter((f) => f.at <= target + 150) : x.slice(13, 19)
  const head = mid(first, 'pitch')
  if (
    first.filter((f) => f.clarity >= 0.8).length < 4 ||
    Math.abs(head - l) > 0.68 ||
    mid(first, 'clarity') < 0.86 ||
    mid(first, 'level') < -26
  )
    return
  const lower = tail.filter((z) => z.clarity > 0.8 && z.pitch < l - 1.55 && z.pitch > l - 4.8)
  if (lower.length < 5 || mid(lower, 'level') < -32) return
  const key = Math.round(mid(lower.slice(0, 7), 'pitch'))
  if (key < l - 4 || key > l - 2) return
  const edge = x.slice(6, 12)
  const low = Math.min(...edge.map((z) => z.level))
  if (quiet) {
    if (
      mid(lower, 'level') - low < 4.2 ||
      mid(first, 'level') - low < 7 ||
      mid(lower, 'level') - mid(first, 'level') > -3
    )
      return

    // 只保留与低音相连的有声区，避免把前后的静音一起弹成等响的长音。
    const floor = mid(lower, 'level') - 7
    const contiguous = (i: number) => {
      const z = x[i]
      return z && z.clarity >= 0.6 && z.level >= floor && z.pitch < l - 0.45 && z.pitch >= l - 5
    }
    let i = x.indexOf(lower[0]!),
      j = i
    while (contiguous(i - 1)) i--
    while (contiguous(j + 1)) j++
    const at = Math.max(b + 15, x[i]!.at - 5),
      end = Math.min(c - 15, x[j]!.at + 10)
    if (end - at >= 55 && lower.filter((z) => z.at >= at && z.at < end).length >= 5)
      return { at, key, end }
    return
  } else {
    if (
      mid(lower, 'level') - low < 0.5 ||
      mid(first, 'color') - mid(x.slice(10, 15), 'color') < 5 ||
      x[13]!.pitch > l - 1.45
    )
      return
  }
  return { at: target - 10, key }
}

function evidence(pcm: DataView, note: Note, next: Note, kind: Boundary) {
  const [a, b, k] = note,
    [c, , l] = next
  if (kind === 'glide' || kind === 'late') return glideStart(pcm, note, next, kind)
  const target = Math.round((a + c) / 2)
  if (kind === 'rise') return brightAttack(pcm, target, k)
  return lowAttack(pcm, target, b, c, l, kind === 'quiet')
}

// 中间唱低不代表字头也要换键。只有头段多数可信的周期都落在邻键，
// 才跟随实际唱出的音高。证据不足时保留原谱主音。
function openingKey(pcm: DataView, start: number, end: number, from: number, next: number) {
  if (from === next) return from
  const part = frames(pcm, start + 10, end - 15, next)
  const votes = part.filter(
    (f) => f.clarity >= 0.8 && f.level >= -30 && Math.abs(f.pitch - next) < 0.5,
  )
  return votes.length > part.length / 2 ? next : from
}

// 滑入后仍可能接同键的第二个字。只有长音接近整拍、原声在末拍附近
// 同时出现能量回升、先暗后亮以及短暂上扬后回到本键，才恢复这次轻触。
function lastSyllable(pcm: DataView, start: number, end: number, key: number, step: number) {
  const beats = Math.round((end - start) / (2 * step))
  if (beats < 3 || Math.abs(end - start - 2 * beats * step) > 0.42 * step) return
  const target = end - Math.round((end - start) / beats)
  const group = frames(pcm, target - 70, target + 141, key)
  if (group.some((f) => f.clarity < 0.75 || f.level < -34 || Math.abs(f.pitch - key) > 1.5)) return
  const before = group.slice(0, 5),
    peak = group.slice(10, 15),
    tail = group.slice(-5)
  const base = mid(before, 'pitch'),
    last = mid(tail, 'pitch')
  if (
    Math.abs(last - key) > 0.45 ||
    Math.abs(base - last) > 0.48 ||
    mid(peak, 'pitch') - Math.max(base, last) < 0.52
  )
    return
  const dip = group.slice(3, 10).reduce((a, b) => (a.level < b.level ? a : b))
  const rise = Math.max(...peak.map((f) => f.level)) - dip.level
  if (
    dip.level > Math.max(...before.slice(0, 3).map((f) => f.level)) - 0.8 ||
    rise < 2.4 ||
    mid(tail, 'color') - mid(group.slice(3, 8), 'color') < 5
  )
    return
  return dip.at + 20
}

// 重新划分已有表情，保留原时间轴。换到同一元音的落点时，弯音仍相对新琴键。
// 同一击里包含两段原始曲线时取各自的时间位置，不把滑入的字头重音再加一次。
export function segment(
  a: Note,
  left: VocalCurve,
  b: Note,
  right: VocalCurve,
  start: number,
  end: number,
  key: number,
  base: Expression,
): Expression {
  const curve: Expression = { ...base, step: 0.01, cents: [], levels: [], brightness: [] }
  for (let t = start; t < end; t += 10) {
    const [note, source] = t < b[0] ? [a, left] : [b, right]
    const j = Math.max(0, Math.min(source.levels.length - 1, Math.round((t - note[0]) / 10)))
    curve.levels.push(source.levels[j]!)
    curve.cents.push(Math.max(-350, Math.min(350, source.cents[j]! + 100 * (note[2] - key))))
    curve.brightness!.push(source.brightness[j]!)
  }
  return curve
}

function measured(pcm: DataView, start: number, end: number, key: number, backingDb: number) {
  const x = frames(pcm, start, end, key)
  const pitched = x.filter((f) => f.clarity >= 0.6 && f.level > -42)
  const mean = pitched.length ? mid(pitched, 'level') : -32
  return {
    step: 0.01,
    backingDb,
    levels: x.map((f) =>
      f.clarity < 0.6 ? 0.08 : Math.max(0.08, Math.min(1.2, 10 ** ((f.level - mean) / 20))),
    ),
    cents: x.map((f) =>
      Math.max(-350, Math.min(350, f.clarity >= 0.6 ? Math.round(100 * (f.pitch - key)) : 0)),
    ),
    brightness: x.map((f) =>
      f.clarity < 0.6 ? 0 : Math.round(Math.max(0, Math.min(100, (f.color + 22) * 3))),
    ),
  }
}

function repeatAfterGlide(
  pcm: DataView,
  joined: Note,
  curve: Expression,
  step: number,
  original: Note,
  right: VocalCurve,
  follow?: Note,
  raw?: unknown,
) {
  // 既可能完全漏掉第二字，也可能在辅音处提前落键。后者只借用有自动表情的相邻同键。
  const [start, stop, key, touch] = joined
  const attached =
    follow &&
    follow[2] === key &&
    follow[0] - stop < 30 &&
    Math.abs(follow[1] - follow[0] - 2 * step) < 0.64 * step
  const after = attached ? follow : original
  const end = after[1]
  const at = lastSyllable(pcm, start, end, key, step)
  // 原谱已经分了字时只允许在一个短辅音的范围内修正。
  if (!at || (attached && Math.abs(follow[0] - at) > 110)) return
  const next = attached ? readExpression(raw, end - after[0]) : right
  if (!measuredCurve(curve) || !measuredCurve(next)) return
  const first: Note = [start, at - 7, key, touch]
  const light = Math.max(1, Math.round(0.79 * touch))
  // 已有的弱字不抬高，也不丢弃它单独实测的力度校准。
  const velocity = attached ? Math.min(follow[3], Math.max(follow[3] - 10, light)) : light
  const second: Note = [at, end, key, velocity]
  const head = segment(joined, curve, after, next, start, at - 7, key, {
    ...curve,
    pianoDipDb: 2,
    pianoDampDb: undefined,
    pianoBalanceDb: undefined,
  })
  // 第二字从原始帧的绝对时刻重采样，避免对合并后的帧下标再舍入一次。
  const tail = segment(
    original,
    right,
    after,
    next,
    at,
    end,
    key,
    attached ? next : { ...next, pianoBalanceDb: undefined, pianoAccentDb: undefined },
  )
  return { first, second, head, tail, attached }
}

// 只处理自动谱，在本机按原声复核。较密的长曲分批让出主线程以响应取消。
export async function vocalTurns(
  audio: ArrayBuffer,
  notes: Phrasing,
  curves: unknown[],
  bpm: unknown,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const intact = { notes, curves, changes: 0 }
  if (typeof bpm !== 'number' || !(bpm >= 60 && bpm <= 220)) return intact
  const pcm = new DataView(audio)
  const step = 30000 / bpm
  const out: Phrasing = [],
    expression: unknown[] = []
  const add = (n: Note, e: unknown) => {
    out.push(n)
    expression.push(e)
  }
  let changes = 0,
    checked = 0
  for (let i = 0; i < notes.length; ++i) {
    const n = notes[i]!,
      q = notes[i + 1]
    const c = candidate(notes, i, step, curves)
    if (c && ++checked % 8 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const hit = c && q && evidence(pcm, n, q, c.kind)
    if (!hit || !c || !q) {
      add(n, curves[i])
      continue
    }
    changes++
    const [a, b, k, v] = n,
      [, , l, w] = q
    const { at, key } = hit
    const { left, right, kind } = c
    const part = (start: number, end: number, midi: number, touch: number, base: Expression) =>
      add([start, end, midi, touch], segment(n, left, q, right, start, end, midi, base))
    if (kind === 'glide') {
      const touch = Math.min(127, Math.round(0.4 * v + 0.6 * w) + 1)
      const joined: Note = [a, q[1], l, touch]
      const curve = segment(n, left, q, right, a, q[1], l, {
        ...right,
        backingDb: left.backingDb,
        pianoAccentDb: left.pianoAccentDb,
        pianoBalanceDb: ((left.pianoBalanceDb ?? 0) + (right.pianoBalanceDb ?? 0)) / 2,
      })
      const repeat = repeatAfterGlide(
        pcm,
        joined,
        curve,
        step,
        q,
        right,
        notes[i + 2],
        curves[i + 2],
      )
      if (!repeat) add(joined, curve)
      else {
        add(repeat.first, repeat.head)
        add(repeat.second, repeat.tail)
        if (repeat.attached) i++
      }
      i++
    } else if (kind === 'late') {
      part(a, at - 7, key, v, { ...left, pianoDipDb: 3, pianoDampDb: undefined })
      part(at, q[1], key, w, { ...right, pianoAccentDb: undefined })
      i++
    } else if (kind === 'rise') {
      part(a, at - 7, k, v, { ...left, pianoDipDb: 0, pianoDampDb: undefined })
      part(at, b, key, Math.max(1, v - 9), {
        ...left,
        pianoAccentDb: undefined,
        pianoBalanceDb: undefined,
      })
    } else {
      const quiet = kind === 'quiet'
      if (quiet) add(n, curves[i])
      else
        part(a, at, openingKey(pcm, a, at, k, l), v, {
          ...left,
          pianoDipDb: 0,
          pianoDampDb: undefined,
          pianoBalanceDb: undefined,
        })
      const end = 'end' in hit && typeof hit.end === 'number' ? hit.end : b
      const extra = measured(pcm, at, end, key, left.backingDb)
      const level = Math.max(1, Math.round(v * (quiet ? 0.4 : 0.51)))
      add([at, end, key, level], extra)
    }
  }
  return changes && out.length <= 8000 ? { notes: out, curves: expression, changes } : intact
}
