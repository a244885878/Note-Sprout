// 伴唱挤进同一条分轨时，两种单声部估计都可能交替跟到另一个人。
// 只在有冲突的帧检查频谱。另一条声部必须确实有能量，不能把真跳进拉回平均音高。
const hann = Float32Array.from({ length: 640 }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / 640))
const coefficients = Array.from(
  { length: 101 },
  (_, i) => 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((i - 69) / 12)) / 8000),
)

function amplitude(pcm: Float32Array, start: number, key: number) {
  const w = coefficients[key]!
  let a = 0,
    b = 0
  for (let j = 0; j < hann.length; j++) {
    const next = pcm[start + j]! * hann[j]! + w * a - b
    b = a
    a = next
  }
  return Math.sqrt(Math.max(0, a * a + b * b - w * a * b))
}

// 混响、伴唱都可能成为最清楚的周期。比较字头的基频和二次谐波，
// 要求两者在相同窗口内都比另一声部强，避免只跟到泛音。
export function strongerEntry(pcm: Float32Array, tick: number, other: number, key: number) {
  if (Math.min(key, other) < 21 || Math.max(key, other) + 12 >= coefficients.length) return false
  let support = 0
  for (let j = 1; j <= 7; j++) {
    const start = (tick + j) * 80 - 280
    if (start < 0 || start + hann.length > pcm.length) return false
    const fundamental = amplitude(pcm, start, key)
    const overtone = amplitude(pcm, start, key + 12)
    if (
      fundamental > Math.max(hann.length * 0.006, amplitude(pcm, start, other) * 1.6) &&
      overtone > Math.max(hann.length * 0.004, amplitude(pcm, start, other + 12) * 1.15)
    )
      support++
  }
  return support >= 3
}

// 短暂掉到下方声部时，在两端之间寻找实际仍在唱的音。
// 候选键必须同时有基频和倍频，不能只凭旋律距离或调内音纠正。
export function upperVoice(pcm: Float32Array, from: number, to: number, low: number, high: number) {
  let best = 0,
    key = low,
    baseline = 0
  for (let k = low; k <= high; k++) {
    let support = 0
    for (let t = from + 2; t < to - 2; t += 2) {
      const start = t * 80 - 280
      if (start < 0 || start + hann.length > pcm.length) continue
      const root = amplitude(pcm, start, k)
      const overtone = amplitude(pcm, start, k + 12)
      support +=
        Math.sqrt(root * overtone) +
        Math.min(0.28 * root, 2 * overtone) +
        0.7 * Math.min(root, overtone)
    }
    if (k === low) baseline = support
    if (support > best) {
      best = support
      key = k
    }
  }
  return best > 2 * baseline && best > (to - from) * hann.length * 0.012 ? key : low
}

// 合唱长音中，模型有时跟着三度、五度和声走，又跳回原音。
// 比较整个候选区间内两条声部各自的基音和第二谐波。只有原声部
// 在大部分窗中同时存在且持续占优，才留在同一键上。
export function holdsLead(
  pcm: Float32Array,
  from: number,
  to: number,
  held: number,
  candidate: number,
) {
  let frames = 0,
    heard = 0,
    stronger = 0,
    loudest = 0,
    first = 0
  const step = to - from <= 7 ? 2 : 3
  for (let t = from + 2; t < to - 1; t += step) {
    const start = t * 80 - 280
    if (start < 0 || start + hann.length > pcm.length) continue
    frames++
    const root = amplitude(pcm, start, held)
    const other = amplitude(pcm, start, candidate)
    if (frames === 1) first = root
    loudest = Math.max(loudest, other)
    const lead = root + amplitude(pcm, start, held + 12) * 0.6
    const alternate = other + amplitude(pcm, start, candidate + 12) * 0.6
    if (root > 0.005 * hann.length && lead > alternate * 0.45) heard++
    if (lead > alternate) stronger++
  }
  if (frames < 2) return false
  if (heard >= frames * 0.79 && stronger >= frames * 0.62) return true
  // 主唱收声时和声会短暂露出。若此前两条声部已同时存在，
  // 不能在主唱减弱后才按一次和声。真正换音通常先放开原音。
  if (to - from > 28 || from < 20) return false
  let overlap = 0,
    peak = 0
  for (let t = from - 14; t <= from - 4; t += 3) {
    const start = t * 80 - 280
    const root = amplitude(pcm, start, held)
    peak = Math.max(peak, root)
    if (root > 0.012 * hann.length && amplitude(pcm, start, candidate) > root * 0.3) overlap++
  }
  if (peak < 0.015 * hann.length) return false
  if (first > peak * 0.45 && loudest < peak * 0.38) return true
  return to - from <= 17 && overlap >= 3 && first > peak * 0.25 && heard > 0
}

export function peak(pcm: Float32Array, frame: number, low: number, high: number, minShare = 0) {
  const start = frame * 80 - 280
  if (start < 0 || start + hann.length > pcm.length) return 0
  const block = hann.map((w, i) => w * pcm[start + i]!)
  let best = 0
  const energy = new Float32Array(89)
  for (let k = low - 1; k <= high + 1; k++) {
    const factor = coefficients[k]!
    let a = 0,
      b = 0
    for (let i = 0; i < block.length; i++) {
      const next = block[i]! + factor * a - b
      b = a
      a = next
    }
    energy[k] = Math.sqrt(Math.max(0, a * a + b * b - factor * a * b))
    if (energy[k]! > energy[best]!) best = k
  }
  if (best < low || best > high) return 0
  if (minShare) {
    let power = 0
    for (const x of block) power += x * x
    if (energy[best]! ** 2 < (minShare ** 2 * power * block.length) / 3) return 0
  }
  const left = energy[best - 1]!,
    right = energy[best + 1]!
  return best + (0.5 * (right - left)) / (2 * energy[best]! - left - right || 1)
}

// 低声段若有稳定、能量足够的基音，不能把它误作合唱产生的共同周期。
// 以 40 ms 的间隔测一次，要求半秒内有多次基音，并且和一个音高候选成八度关系。
function lowRegister(pcm: Float32Array, raw: Float32Array, center: number) {
  const top = Math.min(54, center - 7)
  const low = new Float32Array(Math.ceil(raw.length / 4))
  if (top >= 38)
    for (let k = 0; k < low.length; k++) {
      const i = k * 4
      if (!raw[i] || raw[i]! > top + 14) continue
      const root = peak(pcm, i, 36, top, 0.105)
      const diff = Math.abs(raw[i]! - root)
      if (root && (diff < 1.55 || Math.abs(diff - 12) < 1.55)) low[k] = root
    }
  return (i: number) => {
    const k = Math.round(i / 4)
    let count = 0,
      nearest = 0,
      gap = Infinity
    for (let j = Math.max(0, k - 6); j <= Math.min(low.length - 1, k + 6); j++) {
      if (!low[j]) continue
      count++
      if (Math.abs(k - j) < gap) {
        nearest = low[j]!
        gap = Math.abs(k - j)
      }
    }
    return count >= 4 && gap <= 4 ? nearest : 0
  }
}

type Point = { midi: number; cost: number; via?: Point; index: number }

export function traceLead(
  pcm: Float32Array,
  raw: Float32Array,
  confidence: Float32Array,
  periodic: Float32Array,
) {
  const stable = raw.filter((_, i) => confidence[i]! > 0.7).sort()
  const center = Math.round(stable[stable.length >> 1] ?? 60)
  const bass = lowRegister(pcm, raw, center)
  const result = new Float32Array(raw.length)
  let paths: Point[] = []
  function commit() {
    let best: Point | undefined = paths[0]
    for (const path of paths) if (path.cost < best!.cost) best = path
    while (best) {
      result[best.index] = best.midi
      best = best.via
    }
    paths = []
  }
  for (let i = 0; i < raw.length; i++) {
    const midi = raw[i]!
    if (!midi) continue
    if (paths.length && i - paths[0]!.index > 10) commit()
    const next: Point[] = []
    function consider(value: number, loss: number) {
      if (!value || next.some((p) => Math.abs(p.midi - value) < 0.48)) return
      let via: Point | undefined,
        cost = Infinity
      for (const path of paths) {
        const distance = Math.abs(value - path.midi)
        const change = Math.min(10, Math.max(0, distance - 0.35) * 1.45)
        const total = path.cost + change / (1 + (i - path.index - 1) * 0.25)
        if (total < cost) {
          via = path
          cost = total
        }
      }
      next.push({ midi: value, cost: loss + (via ? cost : 0), via, index: i })
    }
    const q = confidence[i]!
    const yin = periodic[i]!
    const low = bass(i)
    if (
      low &&
      !(q > 0.9 && Math.abs(yin - midi) < 0.4 && midi > low + 8) &&
      (Math.abs(midi - low - 12) < 3.3 || Math.abs(midi - low) < 2.6)
    ) {
      const isLow = Math.abs(midi - low) < 2.6
      consider(isLow ? midi : midi - 12, 0)
      if (!isLow) consider(midi, 0.54)
      if (q < 0.5) consider(low, 0.22)
      paths = next
      continue
    }
    let doubled = 0
    if (midi < center - 8 && q < 0.86) {
      let solid = 0
      for (let j = Math.max(0, i - 12); j <= Math.min(raw.length - 1, i + 12); j++)
        if (Math.abs(raw[j]! - midi) < 1.2 && confidence[j]! > 0.65) solid++
      if (solid < 11)
        for (let j = Math.max(0, i - 45); j <= Math.min(raw.length - 1, i + 45); j++)
          if (Math.abs(raw[j]! - midi - 12) < 1.6 && confidence[j]! > 0.45) doubled++
    }
    consider(midi, doubled >= 5 ? 1.2 : 0)
    if (doubled >= 5) consider(midi + 12, 0.38)
    if (yin) consider(yin, 0.24 + q * 0.5)
    if (
      !yin ||
      Math.abs(yin - midi) > 1.8 ||
      paths.some((p) => Math.abs(p.midi - midi) > 5) ||
      midi < center - 8 ||
      q < 0.5
    ) {
      const strongest = peak(pcm, i, Math.max(36, center - 8), Math.min(87, center + 12))
      if (strongest && Math.abs(strongest - midi) > 4 && Math.abs(strongest - midi - 12) > 1.5)
        consider(strongest, 0.4 + q * 0.35)
    }
    paths = next
  }
  commit()
  return result
}
