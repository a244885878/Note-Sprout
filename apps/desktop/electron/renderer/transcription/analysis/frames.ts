import { carriesTone, continuousTone, periodicity } from './periodicity.ts'
import type { Direct } from './focus.ts'
export type Measurements = {
  direct?: Direct
  /** Basic Pitch 逐键的持续和起音两组概率，256 个原始采样一帧，各占 88 字节。 */
  polyphony?: Uint8Array
  pcm: Int16Array
  /** WORLD 的音分值，5 ms 一帧，0 表示未检出。 */
  world: Int32Array
  /** SwiftF0 的 MIDI 浮点值和置信度，16 ms 一帧。 */
  swift: Float32Array
  /** 音素模型的起声、收声和持续发声概率，20 ms 一帧。 */
  syllables: Float32Array
  /** 跨过起声时谱包络的变化，每个 20 ms 帧只有一个标记。 */
  changes?: Uint8Array
  /** 0 未知，1 延续，2 明显换音素。仅供同音连唱复核。 */
  articulation?: Uint8Array
}

// 25 ms 居中分析窗完全进入或离开近静音区域，实际边界在半窗之外。
export const silentLevel = -68
export function pauseEdges(first: number, last: number) {
  return { end: Math.max(0, first * 5 - 12), resume: last * 5 + 12 }
}

export const pitchFrame = (ms: number) => Math.max(0, Math.round((ms * 22.05) / 256))

// 逐键持续声采用原始 256 样本帧，不能和 5 ms 的基频帧共用下标。
// 两个键都在持续发声时，仅凭单音高模型切换不能认定已经换了主音。
export function keyLevels(map: Uint8Array, start: number, end: number, key: number, other: number) {
  const first = pitchFrame(start),
    last = Math.min(map.length / 176, pitchFrame(end))
  let own = 0,
    extra = 0
  for (let i = first; i < last; i++) {
    own += map[88 * i + key - 21]!
    extra += map[88 * i + other - 21]!
  }
  const size = Math.max(1, last - first) * 255
  return { own: own / size, extra: extra / size }
}

export const frame = (ms: number) => Math.max(0, Math.round(ms / 5))

const validPitch = (v: number, i: number) => v >= 0 && v <= (i % 2 ? 1 : 128)

export function measure({
  pcm,
  polyphony,
  world,
  swift,
  syllables,
  direct,
  changes,
  articulation,
}: Measurements) {
  const duration = Math.ceil((pcm.length * 1000) / 22050)
  const size = Math.ceil((pcm.length * 200) / 22050)
  const samples = Math.floor((pcm.length * 16000) / 22050)
  if (
    !size ||
    duration > 360000 ||
    world.length !== size ||
    (polyphony && polyphony.length !== 176 * Math.ceil(pcm.length / 256)) ||
    swift.length !== 2 * Math.floor(samples / 256) ||
    syllables.length !== 3 * (1 + Math.floor(samples / 320)) ||
    (changes && (changes.length !== syllables.length / 3 || !changes.every((v) => v <= 1))) ||
    (articulation &&
      (articulation.length !== syllables.length / 3 || !articulation.every((v) => v <= 2))) ||
    !world.every((v) => v >= 0 && v <= 10800) ||
    !swift.every(validPitch) ||
    (direct &&
      (direct.swift.length !== swift.length ||
        direct.energy.length !== size * 3 ||
        !direct.swift.every(validPitch) ||
        !direct.energy.every((v) => Number.isFinite(v) && v >= 0))) ||
    !syllables.every((v) => v >= 0 && v <= 1)
  )
    throw new Error('人声测量不完整')

  // 短窗均方电平独立于音高。无声、擦音和八度冲突均不能单独产生新音符。
  const level = new Float32Array(size)
  const pitch = new Float32Array(size)
  const confidence = new Float32Array(size)
  let left = 0,
    right = 0,
    energy = 0
  const edge = (ms: number) => Math.max(0, Math.min(pcm.length, Math.round(ms * 22.05)))
  for (let i = 0; i < size; i++) {
    const t = i * 5
    const start = edge(t - 12.5),
      end = edge(t + 12.5)
    while (right < end) energy += pcm[right++]! ** 2
    while (left < start) energy -= pcm[left++]! ** 2
    level[i] = 10 * Math.log10(1e-10 + energy / ((right - left) * 32768 ** 2))
  }
  const typical = level.slice().sort()[Math.floor(size * 0.85)]!
  const floor = Math.max(-59, Math.min(-39, typical - 26))
  let voiced = 0
  for (let i = 0; i < size; i++) {
    const k = Math.min(swift.length - 2, 2 * Math.round((i * 5) / 16))
    const f = swift[k] ?? 0,
      p = swift[k + 1] ?? 0
    const d = world[i]! / 100
    if (level[i]! < floor || f < 30 || f > 92 || p < 0.34) continue
    if (d && Math.abs(d - f) < 0.68) {
      pitch[i] = d * 0.6 + f * 0.4
      confidence[i] = p
      if (p > 0.6) voiced++
    } else if (p > 0.64) {
      // 复调、叠唱或微弱的字尾。只作为既有音符的旁证。
      pitch[i] = f
      confidence[i] = 0.28
    }
  }
  const canRetune = voiced >= 8
  if (!canRetune && !pitch.some(Boolean)) throw new Error('没有足够的清晰人声')
  // 低声区的强置信帧可能很少。只在待核对的时间、键位内检查，
  // 不让别处短暂唱稳的元音掩盖这里的基频分歧。
  function agrees(start: number, end: number, key: number, ms: number) {
    let run = 0
    for (let i = frame(start); i < Math.min(size, frame(end)); i++) {
      const d = world[i]! / 100
      const offset = Math.min(swift.length - 2, 2 * Math.round((i * 5) / 16))
      if (
        confidence[i]! < 0.5 ||
        level[i]! < floor + 10 ||
        Math.abs(pitch[i]! - key) >= 0.68 ||
        Math.abs(d - swift[offset]!) >= 0.25
      ) {
        run = 0
        continue
      }
      run = run && Math.abs(d - world[i - 1]! / 100) < 0.35 ? run + 1 : 1
      if (run * 5 >= ms) return true
    }
    return false
  }

  function range(from: number, to: number) {
    let high = -100,
      low = 0
    for (let i = frame(from); i < Math.min(size, frame(to)); i++) {
      high = Math.max(high, level[i]!)
      low = Math.min(low, level[i]!)
    }
    return { high, low }
  }
  function quietWindow(time: number, threshold: number) {
    const a = edge(time - 4)
    const b = edge(time + 4)
    let power = 0
    for (let i = a; i < b; i++) power += pcm[i]! ** 2
    return power < threshold * (b - a)
  }
  // 基频帧和 25 ms 音量窗可能跨过一次很短的声门闭合。
  // 只在准备合音或填缝时回看原声，8 ms 内能量确实消失就保留间隔。
  function interrupted(start: number, end: number) {
    const threshold =
      (32768 * 10 ** (Math.max(floor, range(start - 25, end + 25).high - 17) / 20)) ** 2
    for (let t = start - 4; t <= end + 4; t += 2) if (quietWindow(t, threshold)) return true
    return false
  }
  // 对已经确认有起声的短闭合，在原声上用 8 ms 小窗找两侧的静音边缘。
  // 25 ms 窗的音量恢复到元音强度时，新音可能已经过去了一小段。
  function closure(time: number, reference: number) {
    const threshold = (32768 * 10 ** (Math.min(floor, reference - 20) / 20)) ** 2
    // 25 ms 最低点可能落在闭合边上，向两侧各检查一个小窗。
    let middle = time
    for (let d = 1; d <= 8 && !quietWindow(middle, threshold); d++) {
      middle = quietWindow(time - d, threshold) ? time - d : time + d
    }
    if (!quietWindow(middle, threshold)) return
    let first = middle,
      last = middle
    while (first > time - 65 && quietWindow(first - 1, threshold)) --first
    while (last < time + 65 && quietWindow(last + 1, threshold)) ++last
    return { end: first - 4, resume: last + 4 }
  }
  // 在再起声之前找静音。两种基频都消失才认作停唱，原声本身
  // 已接近数字静音时允许检测窗里还带有相邻元音。
  function pause(at: number, search: number) {
    const quiet = (i: number) => {
      const k = Math.min(swift.length - 2, 2 * Math.round((i * 5) / 16))
      return (
        level[i]! < silentLevel ||
        (level[i]! < floor && !world[i] && (!swift[k] || swift[k + 1]! < 0.34))
      )
    }
    let last = frame(at)
    while (last > 0 && last * 5 > at - search && !quiet(last)) last--
    if (!quiet(last)) return
    let first = last
    while (first > 0 && first * 5 > at - 600 && quiet(first - 1)) first--
    if (last - first < 3 || first * 5 <= at - 600) return
    return pauseEdges(first, last)
  }
  // 以较弱一侧的元音为参照，用原声短窗量出下降到 −12 dB 再回到
  // −4 dB 的两段时间。缓慢起伏还要核对低谷内外是否都保持同一周期。
  function envelope(time: number, reference: number, key: number) {
    const threshold = (level: number) => (32768 * 10 ** ((reference - level) / 20)) ** 2
    const low = threshold(12)
    if (!quietWindow(time, low)) return
    let first = time,
      last = time
    while (first > time - 80 && quietWindow(first - 1, low)) --first
    while (last < time + 80 && quietWindow(last + 1, low)) ++last
    if (first === time - 80 || last === time + 80) return
    const width = last - first
    if (width < 9) return
    const shoulder = threshold(4)
    let down = 0,
      up = 0
    while (down < 40 && quietWindow(first - down, shoulder)) ++down
    while (up < 40 && quietWindow(last + up, shoulder)) ++up
    // 低谷两侧的元音可能盖过中间十几毫秒的停唱。沿整个谷底
    // 查找小于环境底噪且比元音低至少 26 dB 的原声小窗。
    const silence = Math.min(threshold(26), (32768 * 10 ** (floor / 20)) ** 2)
    let stopped = false
    for (let t = first - down; t <= last + up; t++)
      if (quietWindow(t, silence)) {
        stopped = true
        break
      }
    const smooth =
      !stopped &&
      down >= 14 &&
      up >= 14 &&
      periodFit(first - 12, last + 12, key) > 0.7 &&
      periodFit(first, last, key) > 0.65
    const closes = width >= 15 && width <= 65 && down <= 12 && up <= 12
    return { smooth, closes, stopped, end: first, resume: last }
  }
  function periodFit(from: number, to: number, key: number) {
    const lag = Math.round(22050 / (440 * 2 ** ((key - 69) / 12)))
    return periodicity(pcm, edge(from), edge(to) - edge(from) - lag, lag)
  }
  // 音量突然恢复也可能同时触发逐键和字头检测。换字的频谱
  // 有变化时保留新字头，否则用低谷两侧的连续波形复核。
  function carriesVowel(dip: number, at: number, key: number, valley: ReturnType<typeof envelope>) {
    if (!valley || valley.stopped || changes?.[Math.round(at / 20)]) return false
    const { end, resume } = valley
    if (Math.abs(resume - at) > 30) return false
    // 低谷覆盖整个 25 ms 检测窗时直接查降幅，否则回看原声小窗。
    const deep = resume - end < 25 ? interrupted(end, resume) : dip >= 17
    // 极弱的间隔还伴随明确收声和字头时，保留独立起音的机会。
    if (deep && peak(at - 25, at + 35) >= 0.4 && peak(at - 75, at + 20, 1) >= 0.32) return false
    const pitch = center(end - 15, resume + 15, key).median
    return carriesTone(pcm, end, resume, Math.abs(pitch - key) <= 0.65 ? pitch : key, deep)
  }
  // 只有靠近这次实际恢复的字头才使用低谷，不能借前一字较早的弱音。
  function fadesThrough(at: number, key: number) {
    const left = range(at - 140, at - 55).high,
      right = range(at + 15, at + 95).high
    let j = frame(at - 85)
    for (let i = j + 1; i < Math.min(size, frame(at + 20)); i++) if (level[i]! < level[j]!) j = i
    const dip = Math.min(left, right) - level[j]!
    if (dip < 8) return false
    const valley = envelope(j * 5, Math.min(left, right), key)
    if (carriesVowel(dip, at, key, valley)) return true
    // 低谷过后如果出现辅音，低谷内的稳定周期就不能代表新字头。
    return (
      valley?.smooth &&
      Math.abs(at - valley.resume) <= 45 &&
      periodFit(at - 12, at + 20, key) > 0.75
    )
  }
  function restBefore(start: number, at: number) {
    const gap = pause(at, 50)
    if (!gap || gap.end < start + 90) return at
    const end = gap.end
    return center(Math.max(start, end - 180), end).clear >= 65 ? end : at
  }
  function peak(from: number, to: number, channel = 0) {
    let value = 0
    const end = Math.min(syllables.length / 3 - 1, Math.floor(to / 20))
    for (let j = Math.max(0, Math.ceil(from / 20)); j <= end; j++)
      value = Math.max(value, syllables[3 * j + channel]!)
    return value
  }
  // 连续元音上的高激活本身不是一次新落键。逐键起音相较字头前
  // 有独立上升，才作为弱换字的保护信号。
  function struck(time: number, key: number, strong = false) {
    const map = polyphony
    if (!map) return false
    const i = pitchFrame(time)
    const at = (j: number) => map[map.length / 2 + Math.max(0, j) * 88 + key - 21] ?? 0
    const low = (at(i - 6) + at(i - 5) + at(i - 4)) / 3
    // 清晰的持续元音需要独立尖峰支持，前一字或稍后收声的激活不能借给这一键。
    if (strong) {
      const high = Math.max(at(i - 1), at(i), at(i + 1), at(i + 2))
      const after = (at(i + 4) + at(i + 5) + at(i + 6)) / 3
      return (
        high >= 0.65 * 255 &&
        high - Math.max(low, after) > 0.4 * 255 &&
        high > Math.max(at(i - 3), at(i + 4))
      )
    }
    let high = 0
    for (let j = i - 3; j <= i + 4; ++j) high = Math.max(high, at(j))
    return high > 0.46 * 255 && high - low > 0.2 * 255
  }

  function attack(time: number) {
    const on = peak(time - 50, time + 65)
    const off = peak(time - 115, time + 35, 1)
    const before = range(time - 125, time - 45).high
    const after = range(time + 10, time + 105).high
    const dip = Math.min(before, after) - range(time - 70, time + 20).low
    return { on, off, dip }
  }
  // 以中间稳定元音为主。快速掠过的半音、抖音和弱尾不应改变主键。
  function center(start: number, end: number, key = 0) {
    const a = frame(start),
      b = Math.min(size, frame(end))
    const high = range(start, end).high
    const bins: { value: number; weight: number }[] = []
    let total = 0,
      near = 0,
      clear = 0,
      weak = 0
    for (let i = a; i < b; i++) {
      const f = pitch[i]!,
        p = confidence[i]!
      if (p < 0.5) {
        if (p && Math.abs(f - key) < 0.75) weak += 5
        continue
      }
      clear += 5
      if (Math.abs(f - key) < 0.68) near += 5
      const speed = Math.abs((pitch[i + 2] ?? 0) - (pitch[i - 2] ?? 0))
      const support = Math.min(1, (i - a + 2) / 7, (b - i + 1) / 8)
      const weight =
        (p * support * Math.max(0.15, 1 - (high - level[i]!) / 18)) / (1 + Math.min(4, 1.8 * speed))
      bins.push({ value: f, weight })
      total += weight
    }
    bins.sort((a, b) => a.value - b.value)
    let median = 0,
      sum = 0
    for (const v of bins) {
      sum += v.weight
      if (sum >= total / 2) {
        median = v.value
        break
      }
    }
    let stable = 0,
      mass = 0
    for (const { value, weight } of bins)
      if (Math.abs(value - median) <= 0.48) {
        stable += 5
        mass += weight
      }
    return { median, stable, share: total ? mass / total : 0, near, weak, clear, high }
  }
  return {
    level,
    polyphony,
    world,
    pitch,
    confidence,
    duration,
    floor,
    range,
    interrupted,
    closure,
    continuousTone: (time: number, key: number) => continuousTone(pcm, time, key),
    periodFit,
    carriesVowel,
    envelope,
    fadesThrough,
    restBefore,
    pause,
    peak,
    center,
    attack,
    struck,
    syllables,
    changes,
    articulation,
    agrees,
    canRetune,
    direct,
    typical,
  }
}
export type Voice = ReturnType<typeof measure>
