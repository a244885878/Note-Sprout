import { readExpression, type Expression } from '../../library/score/expression'
import type { Phrasing } from '../../library/score/phrasing'
import { frames, mid } from '../vocal/sungFrames'
import { sustainedVoice } from '../vocal/sustainedVoice'
import { measuredCurve, segment } from '../vocal/vocalTurns'

type Candidate = { index: number; kind: 'overlap' | 'release' | 'step' }

// 先看已有的表情和相邻音符，不为普通自动谱额外读原音。
function* candidates(notes: Phrasing, curves: unknown[], bpm: unknown): Generator<Candidate> {
  if (typeof bpm !== 'number' || !(bpm >= 60 && bpm <= 220)) return
  const unit = 30000 / bpm
  const count = new Uint16Array(12)
  for (const note of notes) count[note[2] % 12]!++
  for (let i = 1; i + 1 < notes.length; i++) {
    const [, left, prev] = notes[i - 1]!
    const [a, b, k] = notes[i]!
    const [right, end, next] = notes[i + 1]!
    const length = b - a
    if (
      k < 41 ||
      k > 75 ||
      length < 85 ||
      length > Math.min(245, 1.2 * unit) ||
      Math.abs(prev - k) !== 1 ||
      a - left > 100
    )
      continue
    const current = readExpression(curves[i], length)
    if (!measuredCurve(current)) continue
    const before = readExpression(curves[i - 1], left - notes[i - 1]![0])
    const after = readExpression(curves[i + 1], end - right)
    if (!measuredCurve(before) || !measuredCurve(after)) continue

    // 两个相同的长音之间多出短邻音。同一处既不能有换气，也不能有实测的重击。
    if (
      prev === next &&
      a - left <= 12 &&
      right - b <= 12 &&
      left - notes[i - 1]![0] >= length &&
      end - right >= length &&
      (before.pianoDipDb ?? 0) < 2 &&
      (current.pianoAccentDb ?? 0) < 1
    ) {
      yield { index: i, kind: 'overlap' }
      continue
    }
    // 极少出现的下行半音也可能是真实转调。仅把邻音、时间和原始滑音方向
    // 都匹配的少数位置交给原声检查，不按调式批量吸附音高。
    const rare = count[k % 12]!
    if (
      prev !== k + 1 ||
      rare > Math.max(1, notes.length * 0.02) ||
      count[prev % 12]! < Math.max(5, rare * 8)
    )
      continue
    const cents = current.cents
    if (cents[1]! < 45 || Math.max(...cents.slice(0, 5)) < 60) continue
    if (right - b > Math.max(400, 2 * unit) && Math.min(...cents.slice(-4)) < -130)
      yield { index: i, kind: 'release' }
    if (next === k - 1 && a - left < 30 && right - b < 30 && cents.at(-1)! <= 0)
      yield { index: i, kind: 'step' }
  }
}

export function needsAnchorReview(notes: Phrasing, curves: unknown[], bpm: unknown) {
  return !candidates(notes, curves, bpm).next().done
}

// 核对同曲另外两处乐句的前后各两键。若原来的半音也在类似位置重现，保留它。
function repeats(notes: Phrasing, i: number) {
  if (i < 2 || i + 2 >= notes.length) return false
  const [start, , key] = notes[i]!
  let hits = 0,
    last = -Infinity
  for (let j = 2; j + 2 < notes.length; j++) {
    const [t, , k] = notes[j]!
    if (Math.abs(t - start) < 1400 || (k !== key && k !== key + 1)) continue
    if (
      ![-2, -1, 1, 2].every((d) => {
        const ref = notes[i + d]!,
          other = notes[j + d]!
        return ref[2] === other[2] && Math.abs(ref[0] - start - (other[0] - t)) <= 90
      })
    )
      continue
    if (k === key) return false
    if (t - last >= 1400) {
      hits++
      last = t
    }
  }
  return hits >= 2
}

function fallsFrom(pcm: DataView, [start, end, k]: Phrasing[number], release: boolean) {
  const x = frames(pcm, start + 10, end - 5, k)
  const head = x.slice(0, release ? 4 : 6),
    tail = x.slice(-4)
  if (
    head.length + tail.length > x.length ||
    [...head, ...tail].some((pt) => pt.level < -36 || pt.clarity < 0.8)
  )
    return false
  const from = mid(head, 'pitch') - k,
    to = mid(tail, 'pitch') - k
  if (
    from < 0.52 ||
    from > 1.32 ||
    // 40 ms 分析窗也会把一次跳进抹成几帧滑动。大部分落差都在
    // 单窗内完成时，保留原来的选键与力度。
    x.some((p, j) => j >= 4 && x[j - 4]!.pitch - p.pitch > 0.8 * (from - to)) ||
    x.some((p, j) => j >= 3 && p.clarity > 0.8 && p.pitch - x[j - 3]!.pitch > 0.5)
  )
    return false
  if (!release)
    return (
      to <= 0.14 &&
      to > -1 &&
      x.filter((p) => Math.abs(p.pitch - k) < 0.26).length < x.length * 0.55
    )
  // 句尾字头还在前键，随后一路滑落，不能把扫过的半音弹成响亮的落点。
  return (
    to < -1.23 &&
    to > -3.6 &&
    mid(head, 'level') - mid(tail, 'level') > 1.5 &&
    x.filter((p) => Math.abs(p.pitch - k) < 0.39).length <= 4
  )
}

export async function reviewAnchors(
  audio: ArrayBuffer,
  notes: Phrasing,
  curves: unknown[],
  bpm: unknown,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const pcm = new DataView(audio)
  const out = notes.slice(),
    expression = curves.slice()
  let checked = 0,
    removed = 0,
    pitchChanges = 0,
    previous = -2
  for (const { index: i, kind } of candidates(notes, curves, bpm)) {
    if (i <= previous + 1) continue
    if (++checked % 8 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const p = notes[i - 1]!,
      n = notes[i]!
    const [s, t, k, v] = n,
      key = p[2],
      j = i - removed
    const left = readExpression(curves[i - 1], p[1] - p[0]),
      current = readExpression(curves[i], t - s)
    if (!measuredCurve(left) || !measuredCurve(current)) continue
    if (kind === 'overlap') {
      if (!sustainedVoice(pcm, s, t, key, k)) continue
      const base: Expression = {
        ...left,
        pianoDampDb: current.pianoDampDb,
        pianoDipDb: current.pianoDipDb,
      }
      out.splice(j - 1, 2, [p[0], t, key, p[3]])
      const held = segment(p, left, n, current, p[0], t, key, base)
      // 这段并未唱出邻键。弦乐、管乐会读取弯音，不能把误检的半音继续带进去。
      const from = Math.ceil((s - p[0]) / 10)
      const offset = Math.max(-40, Math.min(40, held.cents[from - 1]!))
      for (let m = from; m < held.cents.length; m++)
        held.cents[m] = Math.round(offset * Math.max(0, 1 - (m - from + 1) / 5))
      expression.splice(j - 1, 2, held)
      removed++
    } else {
      const release = kind === 'release'
      if (!fallsFrom(pcm, n, release) || (!release && !repeats(notes, i))) continue
      const touch = release ? Math.max(1, Math.round(v * 0.78)) : v
      out[j] = [s, t, key, touch]
      expression[j] = segment(p, left, n, current, s, t, key, current)
      pitchChanges++
    }
    previous = i
  }
  return pitchChanges || removed
    ? { notes: out, curves: expression, pitchChanges, removed }
    : { notes, curves, pitchChanges, removed }
}
