import { noteGap, type DemoEvent } from '../../library/score/phrasing'
import type { Expression } from '../../library/score/expression'

const unit = (value: number) => Math.min(1, Math.max(0, value))
type Point = { time: number; db: number }
const shortLimit = 0.28

// 演奏时的最大延音与播放时钟保留声部的时限需要一起变化。
export const maxRing = 0.3
export const releaseTime = (carry = 0) => 0.38 + 0.24 * carry

function measured(note: DemoEvent) {
  const curve = note.expression
  return (
    curve?.brightness?.length &&
    (curve.step === 0.01 || curve.step === 0.02) &&
    curve.levels.length >= 6
  )
}

// 原谱的大跳、换气和没有原始表情的手工修订都要松开踏板。
// 区分未测出交界和确实连唱（0 dB）。
function proximity(left?: DemoEvent, right?: DemoEvent) {
  if (!left || !right || !measured(left) || !measured(right)) return 0
  const distance = Math.abs(left.midi - right.midi)
  const interval = right.start - left.start
  if (distance >= 5 || interval <= 0) return 0
  return (
    unit((0.75 - interval) / 0.24) *
    unit((0.26 - (interval - left.seconds)) / 0.15) *
    unit((6.5 - (left.expression?.pianoDipDb ?? 0)) / 4)
  )
}

// 只有在元音上持续向同一方向偏离、旁边又有稳定音身时，
// 才把这段认作滑入或滑出。忽略清辅音、整音偏移和颤音。
// 钢琴不跟着弯音，起音放轻，离开主音时提早收力。
function glide({ levels, cents, step }: Expression, fromEnd: boolean) {
  const delta = fromEnd ? -1 : 1
  let i = fromEnd ? levels.length - 1 : 0
  while ((levels[i] ?? 1) < 0.47) i += delta
  const sign = Math.sign(cents[i] ?? 0)
  if (!sign) return
  const edge = i
  let depth = 0
  while ((levels[i] ?? 0) >= 0.47 && cents[i]! * sign > 82) {
    depth += unit((Math.abs(cents[i]!) - 82) / 68)
    i += delta
  }
  const duration = Math.abs(edge - i) * step
  if (duration < 0.05 || depth * step < 0.035) return
  const time = (fromEnd ? i + 1 : i) * step
  const width = Math.ceil(0.05 / step)
  let stable = 0
  for (let j = 0; j < width; j++, i += delta) {
    if ((levels[i] ?? 0) >= 0.55 && Math.abs(cents[i]!) <= 82) stable++
  }
  if (stable < width * 0.7) return
  return { amount: unit((depth * step) / 0.085), time }
}

// 同时看琴键起音前 40 ms 和整个落键窗口。底鼓较长时，仅让中高频
// 也被盖住的轻键保留部分击弦声。两者取较大值，避免重复加重。
export function maskedAttack(note: DemoEvent, head: number, backing: number, drum: number) {
  if (!drum || !measured(note)) return 0
  const soft = unit((69 - note.velocity) / 14)
  return (
    unit((69 - note.midi) / 6) *
    unit((88 - note.velocity) / 4) *
    unit((note.seconds - 0.11) / 0.076) *
    Math.max(
      unit((head + 25) / 4.6) * unit(drum * 2.6),
      0.57 * soft * unit((backing + 28) / 5) * drum,
    )
  )
}

// 从实际伴奏判断是短促的军鼓，还是低鼓持续盖着琴身。
// 保留同一个落键点，把被掩盖的部分放在鼓头过去、元音还在的时段。
export function onBeat(
  note: DemoEvent,
  drum: number,
  high: number,
  clearing = 0,
  masked = 0,
): Point[] | undefined {
  const { seconds, velocity } = note
  if (!drum || seconds < 0.12 || !measured(note)) return
  const { levels, step } = note.expression!
  const soft = unit((79 - velocity) / 26)
  // 鼓点遮住轻键时把力道留到琴槌落下之后。重击只调整音色。
  const push = masked * unit((83 - velocity) / 18)
  const crest = drum * (0.77 + 3.25 * high + 1.19 * soft) + 2.95 * push
  const reach = Math.min(0.18, seconds * 0.94)
  const intro = levels.findIndex((level) => level > 0.69) * step
  const delay = Math.min(Math.max(0, intro - 0.01) * 0.54, 0.033)

  // 看后半个元音的能量，已收声的短音不能在句末再鼓起来。
  const from = Math.floor(0.53 * levels.length)
  const end = Math.ceil(0.91 * levels.length)
  let sum = 0
  for (let i = from; i < end; i++) sum += levels[i]!
  const sustained =
    unit((sum / (end - from) - 0.5) / 0.36) *
    unit((seconds - 0.125) / 0.073) *
    unit((0.48 - seconds) / 0.18)
  const fresh = unit((0.84 - levels[0]!) / 0.58)
  const support =
    drum * unit((68 - velocity) / 15) * (1 - 0.9 * high) * sustained * (0.71 + 0.29 * fresh)
  // 底鼓很快退下时，让仍在持续的元音在后半拍露出来。强键和军鼓
  // 同时落下时，略迟达到力度峰值，避免把两次冲击叠在一起。
  const lift = 3.1 * clearing * support
  const snare = drum * high * unit((velocity - 59) / 13)
  const shift = 1.1 * snare + 0.24 * lift + support * unit((intro - 0.026) / 0.046)
  const shape = [
    { time: 0.003, db: -0.73 * shift + crest * (0.29 - 0.77 * high) },
    {
      time: 0.012,
      db:
        -shift + crest * (0.77 - 0.2 * high) - delay * 22 * drum + support * (0.37 + 0.45 * fresh),
    },
    { time: 0.038 - 0.009 * high + delay, db: crest - 0.4 * support - 0.84 * shift },
    {
      time: Math.min(0.082 + delay * 0.8, reach * 0.75),
      db: crest * (0.4 - 0.12 * high) + 0.92 * support + 0.37 * lift + 0.98 * snare + push,
    },
  ]
  if (support) {
    const at = Math.max(0.122, Math.min(0.194, seconds * 0.72))
    shape.push(
      { time: at, db: 2.38 * support + lift },
      { time: Math.max(at + 0.021, seconds * 0.9), db: 2 * support + 1.4 * lift },
      { time: seconds + 0.035, db: 0 },
    )
  } else shape.push({ time: reach, db: 0 })
  return shape
}

// 相同的键也要分清再击和重新开口。前一字已经收声，或新字比它
// 轻得多时，不让旧弦抢了下一击。只在实际相邻的两次触键间借弦。
function sameString(left: DemoEvent, right: DemoEvent) {
  const stroke = right.restrike
  const interval = right.start - left.start
  if (left.midi !== right.midi || !stroke || interval > 0.68 || noteGap(left, right) > 0.025)
    return 0
  const gap = left.expression?.pianoDipDb ?? (stroke.release ? 7 : 3)
  const weight = unit((right.velocity - left.velocity + 22) / 16)
  const lifted = stroke.release
    ? unit((stroke.release.duration - 0.075) / 0.06) * unit((stroke.release.dropDb - 4) / 5)
    : 0
  return (
    unit((6 - gap) / 4) *
    unit((right.seconds - 0.07) / 0.05) *
    (0.22 + 0.78 * weight) *
    (1 - 0.8 * lifted)
  )
}

// 连唱不一定要一直踩住踏板。长辅音的两端都很安静，单看交界的
// 音量差容易误认成连唱。以元音开始减弱的时刻决定是否提前松弦。
function releaseDepth(a: DemoEvent, b: DemoEvent) {
  const release = b.restrike?.release
  if (a.midi !== b.midi || !release || noteGap(a, b) > 0.025) return 0
  return (
    unit((release.duration - 0.09) / 0.073) *
    unit((release.dropDb - 4.5) / 5.5) *
    unit((a.seconds - 0.18) / 0.11)
  )
}

// 长辅音常让交界两侧都很轻。按元音结束的位置判断是否真的需要
// 重新发力。短促的经过音仍保留足够的音身。
function articulationGap(a?: DemoEvent, b?: DemoEvent) {
  const release = b?.restrike?.release
  if (!a || !b || !release || a.midi !== b.midi || noteGap(a, b) > 0.025) return 0
  const { duration, dropDb } = release
  return (
    unit((duration - 0.061) / 0.05) *
    unit((dropDb - 3.8) / 5.5) *
    unit((a.seconds - 0.125) / 0.033) *
    unit((a.seconds - duration - 0.032) / 0.039)
  )
}

// 短气口可能刚好跨在两键之间，两边各自的静音都不足以算作收尾。
// 没有测到交界谷深时，要求前尾、后头两侧都持续安静才松手。
function vowelContact(left: Expression, right: Expression) {
  if (left.pianoDipDb !== undefined) return unit((16 - left.pianoDipDb) / 8)
  const peak = Math.max(
    ...left.levels.slice(-Math.round(0.04 / left.step)),
    ...right.levels.slice(0, Math.round(0.04 / right.step)),
  )
  return unit((peak - 0.14) / 0.23)
}

// 左、右各看最多三个音。音高、时值和实测强弱共同决定这一小句的重心。
// 大跳、长音、休止和缺少原始表情的手工修订都截断相邻关系。
export function phraseTouch(
  track: readonly DemoEvent[],
  index: number,
  backing: number,
  drum: number,
) {
  const note = track[index]!
  const space =
    unit((-19 - (note.expression?.backingDb ?? 0)) / 6) * unit((-17 - backing) / 6) * (1 - drum)
  const weight = (n: DemoEvent) =>
    Math.min(2, Math.max(-3, weightDb(n))) +
    0.18 * (n.midi - note.midi) +
    1.55 * unit((n.seconds - 0.1) / 0.33)
  let mass = weight(note)
  let total = 1
  let repeated = 0
  function neighbors(direction: number) {
    let last = note,
      time = 0,
      count = 0
    let close = 1
    if (space && measured(note)) {
      for (let step = 1; step <= 3; step++) {
        const n = track[index + direction * step]
        if (!n || n.expression?.backingDb === undefined || !measured(n)) break
        const left = direction < 0 ? n : last,
          right = direction < 0 ? last : n
        const gap = noteGap(left, right)
        if (
          right.start <= left.start ||
          gap > 0.26 ||
          left.seconds > 0.9 ||
          Math.abs(left.midi - right.midi) >= 5
        )
          break
        time = Math.abs(note.start - n.start)
        // 同键连击也可能隔着一颗短经过音。只看同句中最近的两键，
        // 不跨过停顿、跳进或手工校过的音符去借前一字的触键。
        close = Math.min(
          close,
          unit((0.085 - gap) / 0.02),
          vowelContact(left.expression!, right.expression!),
        )
        if (step <= 2 && n.midi === note.midi)
          repeated = Math.max(repeated, close * unit((0.64 - time) / 0.2))
        const distance = unit(1 - time / 0.92)
        mass += distance * weight(n)
        total += distance
        count++
        if (time > 0.9) break
        last = n
      }
    }
    return { time, count }
  }
  const left = neighbors(-1),
    right = neighbors(1)
  const prev = left.count ? track[index - 1] : undefined
  const next = right.count ? track[index + 1] : undefined
  // 前一键已有足够长的收声，紧随其后的弱字要重新轻落。
  // 此时沿用同键本身的抬指与力度，避免再叠加一遍连奏和字头重音。
  const soften = (a: DemoEvent, b: DemoEvent) =>
    releaseDepth(a, b) * unit((a.velocity - b.velocity) / 6)
  const separate = Math.max(prev ? soften(prev, note) : 0, next ? soften(note, next) : 0)
  const room = space * (1 - separate) * unit((left.count + right.count - 0.3) / 3)
  const restart = room * articulationGap(prev, note)
  const stop = room * articulationGap(note, next)
  // 短音后有充足的换气时间，松手时逐渐落下制音器，不突然闸住尾音。
  const following = track[index + 1]
  const restSeconds =
    following?.expression?.backingDb !== undefined && measured(following)
      ? following.start - note.start - note.seconds
      : 0
  const ending = measured(note)
    ? space * unit((restSeconds - 0.24) / 0.21) * unit((0.46 - note.seconds) / 0.18)
    : 0
  // 只有下一次同键明显更轻才收掉一部分旧弦，避免弱音被余振盖住。
  const yieldToNext =
    next?.midi === note.midi &&
    next.restrike &&
    note.seconds > 0.135 &&
    noteGap(note, next) <= 0.025
      ? room *
        unit((0.358 - note.seconds) / 0.138) *
        unit((note.velocity - next.velocity - 12) / 16)
      : 0
  const start = unit(1 - left.time / 0.62)
  const end = unit(1 - (right.time + note.seconds * 0.25) / 0.77)
  const short = unit((0.32 - note.seconds) / 0.18)
  const same = prev?.midi === note.midi
  const held = same ? unit(1 - (prev.expression?.pianoDipDb ?? 3) / 7) : 0
  // 连击里接在长音后的小音比较轻，原曲明显加重的字只收一部分。
  // 跨越短辅音可以轻触，但不据此踩踏板。
  const reply = prev
    ? room *
      (same ? 0.77 : 0.24 + 0.25 * short) *
      (1 - 0.53 * unit((weightDb(note) - weightDb(prev)) / 4))
    : 0
  const flow = room * unit(0.19 + 0.42 * start + 0.33 * end + 0.34 * short + 0.4 * held)
  const response = prev ? unit((prev.seconds - 0.19) / 0.14) * (same ? 1 : 0.38) : 0
  const preparation = next
    ? unit((next.seconds - 0.2) / 0.19) * (next.midi === note.midi ? 0.74 : 0.38)
    : 0
  const rest = next ? unit((noteGap(note, next) - 0.075) / 0.13) : 0
  const use = room * unit((note.velocity - 48) / 16) * short
  const pickup =
    use *
    unit(1 - 0.29 * (note.expression?.pianoAccentDb ?? 0)) *
    Math.max(response, preparation, rest)
  const touch = unit(pickup + 0.35 * reply)
  const opening = 0.36 * flow + 0.68 * reply + 1.36 * pickup
  // 跟着乐句的轻重走，长音托住，接近句尾时自然收束。
  const line = unit(1 - start - end)
  const sustained = unit((note.seconds - 0.215) / 0.14)
  const direction =
    room * (0.48 * line + 0.29 * start * (1 - end) + 0.82 * sustained - 0.76 * end - 0.26)
  const charge = Math.max(-1, Math.min(1, mass / total / 2.9))
  const trimDb =
    0.18 * room + 0.4 * direction - 0.77 * pickup - 0.24 * reply - use * (same ? 0.23 : 0.11)
  const returnKey = repeated * room * (1 - drum) * unit((note.seconds - 0.11) / 0.06)
  return {
    room,
    repeated: returnKey,
    strongReturn: returnKey * unit((note.velocity - 68) / 10),
    reply: reply * (1 - 0.56 * restart),
    opening: opening * (1 - 0.7 * restart),
    trimDb: trimDb + 0.24 * stop - ending * unit((0.38 - note.seconds) / 0.26),
    flow: flow * (1 - 0.26 * restart),
    touch: touch * (1 - 0.56 * restart),
    charge,
    light: unit((66 - note.velocity) / 14),
    short,
    restart,
    stop,
    ending,
    yieldToNext,
  }
}

function weightDb(note: DemoEvent) {
  const { pianoAccentDb = 0, pianoBalanceDb = 0 } = note.expression ?? {}
  return 25 * Math.log10(Math.max(1, note.velocity) / 70) + 0.8 * (pianoAccentDb + pianoBalanceDb)
}

// 短音的音身还未衰减就接到弱键时，先收前一音的尾巴。
// 同键走再击的制音，隔着休止、跳进和长音都不借用这个动作。
function handover(a: DemoEvent, b: DemoEvent) {
  if (a.midi === b.midi || a.seconds < 0.13 || a.seconds >= 0.39) return 0
  const close = unit((0.07 - noteGap(a, b)) / 0.06) * unit((0.39 - a.seconds) / 0.15)
  return close * unit((weightDb(a) - weightDb(b) - 1.5) / 3.5)
}

function shortRelease(note: DemoEvent, next: DemoEvent, motion: Point[], space: number) {
  const { seconds } = note
  const dip = note.expression?.pianoDipDb
  const release = next.restrike?.release
  if (!release || seconds < 0.15 || seconds >= shortLimit) return
  // 交界两边低到测不出凹口时，还要有持续的弱尾才提前松键。
  const stop = dip === undefined ? unit((release.duration - 0.075) / 0.028) : unit((dip - 5) / 3)
  // 伴奏已盖住尾音时逐步减小额外制音，避免一个采样点的
  // 音量差让本来相同的两次收声相差近 10 dB。
  const room = unit(space / 0.15)
  const depth =
    stop *
    unit((release.dropDb - 4) / 5) *
    unit((0.285 - seconds) / 0.055) *
    room ** 2 *
    (3 - 2 * room)
  if (!depth) return
  const longRelease = unit((release.duration - 0.073) / 0.03) * unit((release.dropDb - 6) / 3)
  const from = Math.max(0.114 - 0.013 * longRelease, seconds - release.duration - 0.024)
  motion.push(
    { time: from, db: 0 },
    { time: Math.max(from + 0.033, seconds - 0.025), db: -(8 + 1.8 * longRelease) * depth },
  )
}

// 人声在辅音处有很短的低谷，琴键不用随每一个辅音完全抬起。
// 只在紧邻的级进或同键之间保留余振。轻声长尾、休止和大跳照旧。
function cushion(note: DemoEvent, next: DemoEvent | undefined, space: number) {
  if (!space || !next || !measured(note) || !measured(next)) return 0
  const interval = next.start - note.start
  const distance = Math.abs(note.midi - next.midi)
  if (distance > 4 || interval <= 0 || interval > 0.58 || note.seconds < 0.095) return 0
  const near = unit((0.058 - (interval - note.seconds)) / 0.04)
  const short = unit((0.49 - interval) / 0.25)
  const close = Math.max(short, 0.54 * unit((0.59 - interval) / 0.16))
  const weight = unit((weightDb(next) - weightDb(note) + 5.4) / 4.6)
  const { levels, step } = note.expression!
  let tail = 0
  for (let j = levels.length - 1; j >= 0 && levels[j]! < 0.45; j--) tail += step
  const repeat = distance === 0
  const dip = note.expression?.pianoDipDb
  const release = unit(((dip ?? 5) - 2) / (repeat || !tail ? 5 : 15))
  return (
    space *
    near *
    close *
    (distance === 1 ? 0.72 : 1) *
    (0.025 + 0.975 * weight) *
    (1 - release) *
    unit((0.21 - tail) / 0.09)
  )
}

export function articulation(
  note: DemoEvent,
  previous: DemoEvent | undefined,
  next: DemoEvent | undefined,
  space: number,
) {
  const { seconds, expression, velocity } = note
  const left = proximity(previous, note)
  const right = proximity(note, next)
  const repeat = next?.midi === note.midi
  const phrase = space * Math.max(left, right)
  const tied = left && previous ? space * sameString(previous, note) : 0
  const passing = unit((0.32 - seconds) / 0.16)
  const soft = unit((77 - velocity) / 19)
  const incoming = phrase && expression && seconds >= 0.18 ? glide(expression, false) : undefined
  const outgoing =
    phrase && expression && seconds >= shortLimit ? glide(expression, true) : undefined
  // 换气前的下滑会使交界两侧都很轻，不能据此长踩踏板。
  const release = next && right ? space * releaseDepth(note, next) : 0
  const lift = Math.max(release, phrase * (outgoing?.amount ?? 0) * 0.8)
  const give = next ? space * right * handover(note, next) : 0
  const receive = previous ? space * left * handover(previous, note) : 0

  // 踏板随下一声收放。如果下一键本身很短，旧弦就不能一直
  // 拖到它的气口。半音相叠容易听见拍频，比其他级进提早收弦。
  const weight = next ? unit((next.velocity - velocity + 26) / 19) : 0
  const clear = next
    ? 1 - unit(((next.expression?.pianoDipDb ?? 0) - 2.1) / 4) * unit((0.42 - next.seconds) / 0.2)
    : 0
  const neighbor = next && Math.abs(next.midi - note.midi) === 1 ? 0.62 : 1
  const reach = repeat && next ? sameString(note, next) * 0.62 : neighbor * (0.13 + 0.87 * weight)
  const finger = 0.76 * space * right * clear * reach * (1 - Math.max(0.7 * give, 0.65 * lift))

  // 连续的同键要给手指抬起的时间。若一字的尾音先弱下去，
  // 交界却仍在连唱，用踏板接住余韵，不把下一字也变成重音。
  const breath = unit(((expression?.pianoDipDb ?? 0) - 3.6) / 4)
  const sustain =
    repeat && next && next.restrike && right
      ? space *
        clear *
        (1 - breath) *
        (1 - 0.76 * lift) *
        unit((seconds - shortLimit) / 0.08) *
        unit((0.59 - seconds) / 0.12)
      : 0
  const bridge =
    space *
    right *
    weight *
    clear *
    (repeat ? 1 : 0.58) *
    unit((0.54 - seconds) / 0.17) *
    (1 - 0.86 * lift) *
    (1 - give)
  const roll = cushion(note, next, space) * clear * (1 - Math.max(0.71 * lift, give))
  const fingerSustain = finger + (1 - finger) * 0.32 * bridge
  const carry = fingerSustain + (1 - fingerSustain) * (repeat ? 0.18 : 0.55) * roll
  const originalPedal =
    Math.max(carry * (repeat ? 0.29 : 0.37), 0.68 * sustain, 0.34 * bridge) * (1 - 0.6 * lift)
  const pedal = originalPedal + (1 - originalPedal) * (repeat ? 0.55 : 0.43) * roll
  const approach = incoming?.amount ?? 0
  const relax =
    phrase *
    (1 - 0.86 * breath) *
    unit(0.32 + 0.35 * left + 0.34 * passing + 0.24 * soft + 0.25 * tied)
  const motion: Point[] = []
  if (relax && seconds >= 0.105) {
    // 原曲有连续元音时，旧弦托住起音。滑入时稍晚到达力度峰值。
    const touch = relax * (0.36 + 0.64 * left)
    // 轻键保留清楚的起音，连续同键的后几下则由旧弦带入。
    const repeatTouch = unit(1.7 * (note.restrike?.touch ?? 0))
    const head =
      1.82 * touch +
      2.4 * approach * phrase +
      1.08 * sustain -
      (0.56 * touch + 0.54 * soft * phrase) * (1 - repeatTouch) -
      0.93 * receive
    motion.push(
      { time: 0.006, db: -0.88 * head - 4.2 * tied },
      { time: 0.021, db: -0.79 * head - 1.1 * tied },
      { time: 0.053 + 0.035 * approach, db: 0.1 * touch - 0.15 * tied },
      { time: 0.099, db: -0.58 * touch + 0.4 * sustain },
    )
    if (sustain && !outgoing) {
      motion.push(
        { time: 0.7 * seconds, db: 0.75 * sustain },
        { time: seconds, db: 0.28 * sustain },
      )
    } else if (outgoing) {
      const at = Math.min(seconds - 0.06, Math.max(0.11, outgoing.time - 0.026))
      motion.push(
        { time: at, db: -0.25 * touch },
        { time: at + 0.06, db: -Math.max(2.7 * phrase * outgoing.amount, 3.25 * give) },
      )
    } else if (seconds >= shortLimit) {
      const lift = unit(1 - (expression?.pianoDipDb ?? 3) / 2) * unit((seconds - 0.24) / 0.12)
      motion.push(
        { time: (0.77 - 0.15 * give) * seconds, db: -0.52 * touch },
        { time: seconds, db: -0.38 * touch - Math.max(1.15 * lift * phrase, 3.25 * give) },
      )
    } else if (give) {
      motion.push(
        { time: Math.max(0.102, 0.64 * seconds), db: -0.25 * touch },
        { time: seconds, db: -0.25 * touch - 3.25 * give },
      )
    }
  }
  if (repeat && next && space && measured(note) && measured(next) && noteGap(note, next) < 0.025) {
    shortRelease(note, next, motion, space)
  }
  return {
    relax,
    carry,
    pedal,
    lift,
    stringFrom: tied > 0.16 ? previous?.start : undefined,
    motion: motion.length ? motion : undefined,
  }
}
