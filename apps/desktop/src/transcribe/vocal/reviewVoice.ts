import { keyEvidence, possibleCrossing, possibleGlide, possibleScoop } from '../pitch/keyEvidence'
import type { Onset } from '../pitch/pitch'
import { glideColor } from './vowel'

type Boundary = (
  t: number,
  key: number,
) => {
  change: number
  dip: number
  conf: number
  ratio: number
}
type Sample = (tick: number) => number
const tick = (t: number) => Math.round(t * 100)

// 辅助模型只核对有疑问的键。以原始分轨的 10 ms 位置查询，
// 不用伴奏和弦补旋律，也不从多声部模型里直接选最响的键。
export function reviewVoice(
  voiceModel: Uint8Array,
  pitch: Sample,
  q: Sample,
  level: Sample,
  edge: Boundary,
  step: number,
) {
  // 连唱和滑尾的两端可能停在邻键上。只让两种模型都确认的元音中心改键。
  function center(key: number, a: number, b: number, fading = false) {
    if (b - a < 11) return key
    const trim = Math.min(8, Math.round((b - a) * 0.22))
    const from = a + trim,
      to = b - trim
    const pitches: number[] = []
    for (let j = from; j < to; j++) {
      if (q(j) > 0.6) pitches.push(pitch(j))
    }
    const middle = Math.round(pitches.sort((x, y) => x - y)[pitches.length >> 1] ?? key)
    if (
      Math.abs(middle - key) !== 1 ||
      pitches.filter((f) => Math.abs(f - middle) < 0.5).length < Math.max(6, (to - from) * 0.68)
    )
      return key
    const current = keyEvidence(voiceModel, key, from / 100, to / 100)
    const other = keyEvidence(voiceModel, middle, from / 100, to / 100)
    // 衰减中的尾音整体能量低，仍要求候选键在元音中持续领先。
    const floor = fading ? 0.38 : 0.44
    return current && other && other.mean > floor && other.mean - current.mean > 0.14 ? middle : key
  }

  // 两声部同时响时，单基频可能被短暂拉到另一个声部。只有主音
  // 贯穿整个跳进且返回没有新字头，才把三段连回原来的一次持键。
  function crossing(prev: Onset, n: Onset, next: Onset) {
    if (!possibleCrossing(prev, n, next, step)) return false
    const hold = keyEvidence(voiceModel, prev.midi, n.start, n.end)
    if (!hold || hold.floor < 0.45 || hold.mean < 0.56) return false
    const before = keyEvidence(
      voiceModel,
      prev.midi,
      Math.max(prev.start, prev.end - step),
      prev.end,
    )
    const after = keyEvidence(
      voiceModel,
      next.midi,
      next.start,
      Math.min(next.end, next.start + step),
    )
    const other = keyEvidence(voiceModel, n.midi, n.start, n.end)
    if (
      !before ||
      !after ||
      !other ||
      before.mean < 0.4 ||
      after.mean < 0.4 ||
      other.mean > hold.mean + 0.1 ||
      after.onset > 0.6
    )
      return false
    return edge(tick(n.start), prev.midi).dip > 0.48 && edge(tick(next.start), next.midi).dip > 0.48
  }

  // 气口后从两键之间滑进来。落点与另一次同句相同、字头本身
  // 没唱稳且中途没有换字时，钢琴只弹落点，弓弦仍能读取滑音曲线。
  function scoop(prev: Onset, n: Onset, next: Onset, a: number, b: number) {
    if (!possibleScoop(prev, n, next, step)) return false
    const key = keyEvidence(voiceModel, n.midi, n.start, n.end)
    if (!key || key.peak >= 0.42 || key.mean > 0.33) return false
    const glide = keyEvidence(voiceModel, n.midi + 1, n.start, n.end)
    const landing = keyEvidence(
      voiceModel,
      next.midi,
      next.start,
      Math.min(next.end, next.start + step),
    )
    if (!glide || glide.mean <= key.mean + 0.12 || !landing || landing.mean < 0.48) return false
    let rising = 0
    for (let i = a; i < b; i++) if (q(i) > 0.5 && Math.abs(pitch(i) - (n.midi + 1)) < 0.55) rising++
    const join = edge(b, next.midi)
    return rising >= 4 && join.dip > 0.48 && join.change < 0.48
  }

  // 同一字的短滑入。前音若已唱稳、元音发生变化或音高阶跃，
  // 保留两键。确认滑入后仍由原始连续曲线驱动弓弦与管乐。
  function glide(n: Onset, next: Onset, pcm: Float32Array, repeated?: () => boolean) {
    if (!possibleGlide(n, next, step)) return false
    const start = tick(n.start),
      at = tick(next.start)
    const initial = keyEvidence(voiceModel, n.midi, n.start, n.end)
    const landing = keyEvidence(
      voiceModel,
      next.midi,
      next.start,
      Math.min(next.end, next.start + 0.24),
    )
    if (!initial || !landing || landing.mean < Math.max(0.52, initial.mean + 0.09)) return false
    let stable = 0,
      run = 0,
      longest = 0
    for (let i = start; i < at; i++) {
      if (q(i) > 0.6 && Math.abs(pitch(i) - n.midi) < 0.39) {
        stable++
        longest = Math.max(longest, ++run)
        if (longest >= 10) return false
      } else run = 0
    }
    let held = 0
    for (let i = at; i < Math.min(at + 24, tick(next.end)); i++) {
      if (q(i) > 0.55 && Math.abs(pitch(i) - next.midi) < 0.49) held++
    }
    // 落点更长且其持续音证据远强于字头时，允许滑入途中音色略有变化。
    // 两个音都有清楚的音身时沿用更严格的换字检查。
    const pickup =
      landing.mean > initial.mean * 1.8 && next.end - next.start > 2 * (n.end - n.start)
    if (held < 12) return false
    // 两个键都有独立起音，前音也短暂唱稳时，再核对同一录音中
    // 另一遍更清楚的字头。只滑过这个音或只有起音峰时照常判断。
    if (
      longest >= 5 &&
      stable >= 7 &&
      initial.mean >= 0.45 &&
      Math.min(initial.onset, landing.onset) >= 0.7 &&
      repeated?.()
    )
      return false
    const join = edge(at, next.midi)
    // 同一元音上滑或下滑，检测器会把沿途的琴键也报成起音。前音
    // 短暂停留、主音稳定且音高连续时，用一次落键接住整个字。
    const span = next.start - n.start
    const duration = next.end - next.start
    const direction = Math.sign(next.midi - n.midi)
    let passing =
      Math.abs(next.midi - n.midi) === 2 &&
      longest <= 5 &&
      stable <= 0.4 * (at - start) &&
      held >= 14 &&
      landing.mean >= initial.mean + 0.2 &&
      join.dip > 0.6 &&
      q(at - 5) >= 0.7
    // 快速滑过下方键时，检测器相邻帧可能跨过一个半音。只有短音
    // 没有唱稳、落点明显更强且元音保持不变，才允许这种快滑入。
    const weak =
      longest <= 6 && initial.mean < 0.4 && landing.mean - initial.mean > 0.2 && join.change < 0.4
    let moving = 0
    for (let j = at - 4; j <= at + 4; j++) {
      const delta = (pitch(j) - pitch(j - 1)) * direction
      if (q(j) < 0.6 || delta > (weak ? 1.35 : 0.86) || delta < -0.28) return false
      if (q(j) < 0.7 || delta > 0.85 || delta < -0.2) passing = false
      if (delta > 0.14) moving++
    }
    if (moving < 3) return false
    const color = glideColor(pcm, at, pitch)
    if (passing && moving >= 4) {
      const sustained = duration >= 2 * span && held >= 18 && landing.mean > 0.6 && join.dip > 0.7
      if (color < (sustained ? 0.39 : 0.31)) return true
    }
    // 其余滑入仍只处理不足一格的上行弱起。落在节拍边缘而已经唱稳
    // 的前音，不能仅凭后一个元音更响就省去。
    if (direction < 0 || span > step || duration < Math.max(0.2, span * (weak ? 1.2 : 1.5)))
      return false
    if (join.dip < (weak ? 0.54 : pickup ? 0.6 : 0.62)) return false
    const short = at - start <= 13 && longest <= 7 && join.dip > 0.8
    const limit = join.dip < 0.6 ? 0.23 : pickup || short || weak ? 0.35 : 0.3
    return color < limit
  }

  // 收声时音高会向下漂，基频跟踪器又把最后一口气拉回原键。
  // 整段持续走弱、末尾没有重新唱稳，才让原键自然收掉。
  function fadingTurn(prev: Onset, n: Onset, next: Onset) {
    if (
      prev.midi !== next.midi ||
      prev.midi - n.midi !== 1 ||
      prev.end - prev.start < step * 1.5 ||
      n.end - n.start > step ||
      n.start - prev.end > 0.03 ||
      next.start - n.end > 0.03 ||
      next.end - next.start < step
    )
      return false
    const dip = keyEvidence(voiceModel, n.midi, n.start, n.end)
    const back = keyEvidence(voiceModel, next.midi, next.start, next.end)
    if (
      !dip ||
      !back ||
      dip.mean > 0.5 ||
      dip.onset > 0.65 ||
      back.onset > 0.45 ||
      back.mean > 0.28
    )
      return false
    const join = edge(tick(n.start), n.midi)
    if (join.dip < 0.65 || join.change > 0.35) return false
    function energy(note: Onset) {
      let total = 0
      for (let j = tick(note.start); j < tick(note.end); j++) total += level(j) ** 2
      return total / (note.end - note.start)
    }
    const middle = energy(n)
    if (middle > energy(prev) * 0.78 || energy(next) > middle * 0.85) return false
    let returned = 0
    for (let j = tick(next.start); j < tick(next.end); j++) {
      if (q(j) > 0.55 && Math.abs(pitch(j) - next.midi) < 0.48) returned++
    }
    return returned < 6
  }

  // 弱回声可以和原字一样准。只在听不到新起音、字头没有独立抬升时，
  // 把衰减部分交给上一键。轻声再唱即使比上一字弱，也有自己的起伏。
  function echo(prev: Onset, n: Onset, a: number, b: number) {
    if (n.midi !== prev.midi || n.start - prev.end > 0.06 || a < 12) return false
    const key = keyEvidence(voiceModel, n.midi, n.start, n.end)
    if (!key || key.onset > 0.42 || key.mean > 0.35) return false
    const from = Math.max(tick(prev.start), a - 45)
    if (a - from < 15 || b - a < 6) return false
    let left = 0,
      right = 0,
      peak = 0,
      head = 0
    for (let i = from; i < a; i++) {
      left += level(i) ** 2
      peak = Math.max(peak, level(i))
    }
    for (let i = a; i < b; i++) {
      right += level(i) ** 2
      if (i >= a + 3) head = Math.max(head, level(i))
    }
    if (right / (b - a) > (0.38 * left) / (a - from)) return false
    const e = edge(a, n.midi)
    if (e.change >= 0.5 || e.dip <= 0.4) return false
    if (e.dip > 0.78 || head < peak * 0.44) return true

    // 长元音的衰减会有起伏，末几帧也可能已混入下一字的辅音。
    // 只在分界前后基音连续、没有独立起音且尾音始终弱于前音时合并。
    if (a - from < 35 || b - a < 16 || n.start - prev.end > 0.02 || key.onset > 0.3) return false
    for (let i = a - 5; i < a + 10; i++) {
      if (q(i) < 0.5 || Math.abs(pitch(i) - n.midi) > 0.55) return false
    }
    for (let i = a + 3; i < b - 3; i++) if (level(i) >= peak * 0.5) return false
    return true
  }
  // 气口两边常有一条跨过好几个键的滑线。检查原始基频走过的路程，
  // 排除颤音、回转和真正停稳的短音。连续音高仍由原曲的表情曲线保存。
  function sweep(a: number, b: number, direction: number) {
    let last = 0,
      distance = 0,
      reverse = 0,
      count = 0
    for (let i = Math.max(0, a); i < b; i++) {
      if (q(i) < 0.5) continue
      const p = pitch(i)
      if (last) {
        const step = (p - last) * direction
        if (step > 3) return false
        if (step < 0) reverse -= step
        distance += step
      }
      last = p
      count++
    }
    return count >= 7 && distance > 2.5 && reverse < 0.85
  }

  function slide(
    prev: Onset | undefined,
    n: Onset,
    next: Onset | undefined,
    a: number,
    b: number,
    stable: number,
  ) {
    const gap = next ? next.start - n.end : Infinity
    const key = keyEvidence(voiceModel, n.midi, n.start, n.end)
    if (
      key &&
      next &&
      gap < 0.025 &&
      (!prev || n.start - prev.end > 0.12) &&
      next.midi - n.midi >= 2 &&
      next.midi - n.midi <= 8 &&
      key.peak < 0.32 &&
      key.onset < 0.48 &&
      stable >= 6 &&
      sweep(a, b, 1)
    ) {
      // 气口后已经接近落点才按键。
      return 'after'
    }
    if (
      key &&
      prev &&
      gap > 0.18 &&
      n.start - prev.end < 0.04 &&
      prev.end - prev.start > step &&
      prev.midi - n.midi >= 2 &&
      prev.midi - n.midi <= 5 &&
      key.peak < 0.46 &&
      key.mean < 0.32 &&
      level(b - 2) < 0.52 * level(a) &&
      edge(a, n.midi).dip > 0.65 &&
      sweep(a - 6, b, -1)
    ) {
      return 'before'
    }
    // 辅音或叠唱使跟踪器短暂下坠。若字头没有站稳，后面的元音
    // 音高明确，中间又没第二次开口，就只在这个字上按一次。
    if (
      !key ||
      !next ||
      !prev ||
      gap > 0.025 ||
      key.peak >= 0.4 ||
      key.mean >= 0.3 ||
      next.midi <= n.midi ||
      next.midi - n.midi > 5 ||
      stable < 10 ||
      next.end - next.start < step * 1.25
    )
      return
    const landing = keyEvidence(
      voiceModel,
      next.midi,
      next.start,
      Math.min(next.end, next.start + step),
    )
    if (!landing || landing.peak < 0.6 || landing.mean < 0.42) return
    const join = edge(b, next.midi)
    if (join.dip < 0.48 || join.change > 0.36) return
    if (prev.midi === n.midi && n.start - prev.end < 0.03 && key.onset < 0.34) return 'before'
    if (prev.midi <= next.midi) return
    if (n.start - prev.end > 0.1) return key.onset < 0.4 ? 'after' : undefined
    const head = edge(a, n.midi)
    const consonant = head.dip < 0.45 || (head.conf < 0.25 && head.ratio > 2)
    if (consonant && head.change > 0.4) return 'vowel'
  }

  // 有时一句的两次换音被标在后面的回声上。只有原始基频先离开、
  // 再回到主音，并且两处均有独立起音时，才把这两次按键移回原处。
  function turn(n: Onset, end: number) {
    if (n.end - n.start < step * 2.6) return
    const a = tick(n.start),
      b = tick(n.end)
    const near = (i: number, k: number) => q(i) >= 0.36 && Math.abs(pitch(i) - k) < 0.52
    const minimum = Math.max(9, Math.round(step * 45))
    for (let i = a + minimum; i < b - minimum; i++) {
      const key = Math.round(pitch(i))
      const span = Math.abs(key - n.midi)
      if (span < 2 || span > 4 || !near(i, key)) continue
      const start = i
      while (i < b && near(i, key)) i++
      if (i - start < minimum || !near(start - 5, n.midi)) continue
      const from = (start - 3) / 100
      const moved = keyEvidence(voiceModel, key, from, i / 100)
      if (!moved || moved.onset < 0.64 || moved.peak < 0.5) continue
      let back = i
      // 过渡处两条轨迹可能短暂交替，取第一个连续回稳的时刻。
      while (
        back < i + 12 &&
        back + minimum <= b &&
        !(near(back, n.midi) && near(back + 2, n.midi) && q(back) >= 0.6)
      )
        back++
      if (back + minimum > b || back >= i + 12) continue
      let held = 0
      for (let j = back; j < back + minimum; j++) if (near(j, n.midi)) held++
      const returned = keyEvidence(voiceModel, n.midi, back / 100, n.end)
      if (held >= minimum * 0.7 && returned && returned.onset >= 0.48 && returned.peak > 0.43) {
        return {
          middle: { start: from, end: back / 100, midi: key },
          returned: { start: back / 100, end, midi: n.midi },
        }
      }
    }
  }

  return { center, crossing, echo, fadingTurn, glide, scoop, slide, turn }
}
