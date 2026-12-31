import { analysisRate, type Onset } from '../pitch/pitch'
import { peak } from '../layers/unison'
import { upperLine } from '../layers/upperLine'
import { keyEvidence } from '../pitch/keyEvidence'
import { introReplies, partial } from './introReply'

// 用连续几拍里的元音强度寻找第一句。前面若已有成句的轻唱，不能仅因副歌更响就推迟进唱。
export function preludeBars(voice: Float32Array, notes: Onset[], step: number) {
  if (!notes.length) return 0
  const width = step * analysisRate
  const count = Math.ceil(voice.length / width)
  const power = Array.from({ length: count }, (_, i) => {
    const from = Math.round(i * width)
    const to = Math.min(voice.length, Math.round((i + 1) * width))
    let sum = 0
    for (let j = from; j < to; j++) sum += voice[j]! ** 2
    return Math.sqrt(sum / Math.max(1, to - from))
  })
  const voiced = power.filter((v) => v > 0.003).sort((a, b) => a - b)
  const typical = voiced[Math.floor(voiced.length * 0.75)] ?? 0
  let start = notes[0]!.start
  if (typical && notes.length >= 12) {
    for (const [i, n] of notes.entries()) {
      if (n.start > Math.min(64, count * step * 0.45)) break
      if (i > 0 && n.start - notes[i - 1]!.end < 0.22) continue
      const pos = Math.floor(n.start / step + 0.25)
      const phrase = power.slice(pos, pos + 12)
      const sustained = phrase.filter((v) => v > typical * 0.46).length
      const strong = phrase.filter((v) => v > typical * 0.75).length
      if (sustained >= 9 || (strong >= 4 && sustained >= 6)) {
        start = n.start
        break
      }
    }
  }
  // 只提取完整的前奏小节。弱起落在最后一拍时提前交给弹唱循环。
  return Math.floor((start / step + 0.4) / 8)
}

// 钢琴只能弹一条线。比较伴奏中各候选的基频、泛音和相对前一格的新起音，
// 避免每一格都取最响的低音或把同一根弦的余振弹成一串重复音。
function windowed(signal: Float32Array, start: number, end: number) {
  const samples = signal.slice(start, end)
  const n = samples.length
  for (let i = 0; i < n; i++) samples[i]! *= 1 - Math.cos((2 * Math.PI * i) / n)
  return samples
}

function partials(signal: Float32Array, start: number, end: number, wide = false, detune = 0) {
  const samples = windowed(signal, start, end)
  const levels = new Float64Array(wide ? 107 : 96)
  if (samples.length < 320) return levels
  for (let midi = detune ? 60 : wide ? 36 : 48; midi < levels.length; midi++)
    levels[midi] = partial(samples, midi + detune)
  return levels
}

export function introLine(
  harmony: Float32Array,
  notes: Onset[],
  step: number,
  bars: number,
  tonal: (midi: number) => number,
  fromBar = 0,
  downbeat?: { bass: Float32Array; offset: number; roots: number[] },
  harmonyModel?: Uint8Array,
  voice?: Float32Array,
) {
  const width = analysisRate * step
  // 用较短且靠近拍头的窗捕捉右手高音。只拿候选音做比较，不移动拍子，
  // 同一首歌从混合伴奏恢复时也可使用，不能要求用户重新跑分轨。
  const size = Math.round(Math.min(analysisRate * 0.17, width * 0.88))
  const spectrum = (i: number, detune: number) => {
    const center = Math.round((fromBar * 8 + i + 0.31) * width)
    const from = center - Math.floor(size / 2)
    return partials(harmony, Math.max(0, from), from + size, true, detune)
  }
  // 间奏起始处仍能听到上小节的尾音，保留前一格作为起音比较基线。
  const evidence =
    harmonyModel &&
    ((slot: number, key: number) => {
      const start = (fromBar * 8 + slot) * step
      return keyEvidence(harmonyModel, key, start, start + Math.min(0.22, step))
    })
  const upper = upperLine(bars * 8, spectrum, fromBar > 0 ? spectrum(-1, 0) : undefined, evidence)
  if (upper) return upper
  const answers = voice && introReplies(voice, harmony, notes, step, fromBar * 8, bars * 8)
  const frames = Array.from({ length: bars * 8 }, (_, i) =>
    partials(
      harmony,
      Math.round((fromBar * 8 + i + 0.08) * width),
      Math.round((fromBar * 8 + i + 0.96) * width),
    ),
  )
  const peaks = frames.map((f) => Math.max(...f.subarray(48, 82))).sort((a, b) => a - b)
  const reference = Math.max(0.0001, peaks[Math.floor(peaks.length * 0.8)] ?? 0)
  // 取段内强音的中位音域。泛音的一个错误选择不能带着后续整句一起偏移。
  const centers = frames
    .flatMap((frame) => {
      const peak = Math.max(...frame.subarray(48, 82))
      return peak > reference * 0.28 ? [frame.indexOf(peak)] : []
    })
    .sort((a, b) => a - b)
  const home = centers[Math.floor(centers.length / 2)] ?? 60
  let hand = home,
    last = 0,
    head = 0
  return Array.from({ length: bars }, (_, bar) => {
    const strum: number[] = []
    const pattern: number[] = []
    const replies = new Set<number>()
    const melody = new Set<number>()
    const root = downbeat?.roots[bar]
    // 低音先响、上方的拨弦后进时，不能把第二个音提前到强拍。
    // 和弦只给出候选，贝斯轨中必须有独立的根音起奏。
    let bassEntry = false
    let lowEntry = 0
    if (downbeat && root) {
      const slot = (fromBar + bar) * 8 + downbeat.offset
      const hasRoot = (at: number) => {
        const n = peak(
          downbeat.bass,
          Math.round((slot + at) * step * 100),
          root - 1,
          root + 1,
          0.35,
        )
        return Math.abs(n - root) < 0.65
      }
      bassEntry = !hasRoot(-0.38) && hasRoot(0.32) && hasRoot(0.62)
      // 贝斯实奏可能低于和弦表的参考音区。用较长的窗核对低八度的
      // 基频和倍频，排除前一拍延音、只有底鼓的冲击和弱串音。
      const at = Math.round(slot * width)
      const size = Math.round(Math.min(width * 1.3, 0.28 * analysisRate))
      const body = windowed(downbeat.bass, at, at + size)
      const before = windowed(downbeat.bass, Math.max(0, at - size), at)
      const low = root - 12
      const fundamental = partial(body, low)
      if (
        body.length === size &&
        fundamental > 0.018 &&
        fundamental > 2.5 * partial(before, low) &&
        partial(body, root) > 0.008 &&
        fundamental > Math.max(partial(body, low - 2), partial(body, low + 2)) * 1.3
      ) {
        bassEntry = true
        lowEntry = fundamental
      }
    }
    for (let j = 0; j < 8; j++) {
      const i = bar * 8 + j
      const frame = frames[i]!
      const before = frames[i - 1]
      let key = 0,
        best = 0
      for (let m = 48; m <= 81; m++) {
        const power = frame[m]!
        if (power < reference * 0.105) continue
        const change = Math.max(0, power - (before?.[m] ?? 0))
        const jump = Math.abs(m - hand)
        const proximity = 1 / (1 + Math.min(jump, 12) * 0.025)
        const strength = power + change * 1.35 + Math.min(power, frame[m + 12]!) * 0.6
        const value = strength * proximity * (1 + tonal(m) * 0.55)
        if (value > best) {
          best = value
          key = m
        }
      }
      // 采样人声的应答也属于前奏。只在器乐让出的空隙中接入，保持单手可弹。
      const center = (fromBar * 8 + i + 0.5) * step
      while (head < notes.length && notes[head]!.end < center) head++
      const response = notes[head]
      if (
        (best < reference * 0.4 || (key === last && best < reference * 1.25)) &&
        response &&
        response.start <= center
      ) {
        key = response.midi
        best = reference * 0.75
        if (response.end - response.start >= step * 0.55 && last !== key) replies.add(j)
      }
      // 贝斯独立起奏且明显强于伴奏时，弱拨弦不抢强拍。保留强旋律
      // 和独立应答，避免仅因低频较响而把整段弹成贝斯。
      if (
        bassEntry &&
        root &&
        j === downbeat!.offset &&
        (best < reference * 1.1 ||
          key % 12 === root % 12 ||
          (best < reference * 1.6 && !replies.has(j) && lowEntry > frame[key]! * 4))
      ) {
        key = root + 12
        best = reference * 1.8
        replies.delete(j)
      }
      // 超出手位的大跳才换八度，就近选取相同音名，保持旋律线和原调。
      if (key) {
        const distance = (m: number) => Math.abs(m - hand) + Math.abs(m - home) * 0.8
        const natural = key
        for (const candidate of [natural - 12, natural + 12])
          if (candidate >= 45 && candidate <= 84 && distance(candidate) + 4 < distance(key))
            key = candidate
      }
      // 小节首不重新敲上小节的余音。
      if (!j && key === last) key = 0
      const tied = !!j && key === last && key > 0
      const accent = j === downbeat?.offset ? 5 : j % 2 === (downbeat?.offset ?? 0) % 2 ? 0 : -5
      const velocity = Math.round(47 + 17 * Math.min(1, best / (1.8 * reference)) + accent)
      strum.push(tied ? -1 : key ? velocity : 0)
      pattern.push(tied ? 0 : key)
      if (key) hand = key
      last = key
    }
    // 拨弦和采样分开选音，避免上方旋律改变下一句的手位或把强拍变成延音。
    if (answers?.size) {
      for (let j = 0; j < 8; j++) {
        const index = bar * 8 + j
        const answer = answers.get(index)
        if (!answer) continue
        const { key, velocity } = answer
        if (answers.get(index - 1)?.key === key) {
          // 跨小节的应答仍在响。若下一格才是强拍，别把同音的残响低八度再弹一次。
          if (!j && downbeat?.offset && pattern[0] === key - 12 && strum[1] !== -1) {
            pattern[0] = 0
            strum[0] = 0
          }
          if (!j || !melody.has(j - 1)) continue
          pattern[j] = 0
          strum[j] = -1
          melody.add(j)
          continue
        }
        const before = frames[index - 1]
        const prior = pattern[j - 1]
        if (
          before &&
          prior &&
          key - prior > 12 &&
          !melody.has(j - 1) &&
          before[prior + 12]! > Math.max(reference * 0.18, before[prior]! * 0.8)
        )
          pattern[j - 1] = prior + 12
        pattern[j] = key
        strum[j] = velocity
        melody.add(j)
        replies.add(j)
      }
    }
    if (melody.size) {
      // 分开强拍低音、经过拨弦与上方应答。轻带内声，不把相邻几次
      // 拨弦和旋律压成一样响。只有录音中可辨别的低音才保留重心。
      for (let j = 0; j < 8; j++) {
        if (strum[j]! <= 0 || melody.has(j)) continue
        const bass = bassEntry && j === downbeat!.offset
        strum[j] = Math.round((bass ? 52 : 42) + (strum[j]! - 50) * 0.56)
      }
    }
    // 保留强拍和段末落音。上声部确有独立回应且换指时间够时允许再留一格。
    if (step < 0.26) {
      const attacks = pattern.flatMap((m, j) => (m ? [j] : []))
      const multiple = attacks.filter((j) => replies.has(j)).length >= 2
      const limit = !multiple ? 5 : melody.size && step >= 0.19 ? 7 : 6
      const score = (j: number) => {
        const k = attacks.indexOf(j)
        const repeated = pattern[attacks[k - 1]!] === pattern[attacks[k + 1]!]
        // 优先保留强拍后有独立拨弦的第二个音，次要的同音应答可以让位。
        const second = bassEntry && j === downbeat!.offset + 1
        return (
          strum[j]! +
          (second ? 10 : 0) +
          (repeated ? 8 : 0) +
          (melody.has(j) ? 24 : replies.has(j) ? 12 : 0)
        )
      }
      const inner = attacks.slice(1, -1).sort((a, b) => score(a) - score(b))
      const first = attacks[0]
      if (
        first !== undefined &&
        !bassEntry &&
        attacks.length > limit &&
        !replies.has(first) &&
        strum[first]! < 61 &&
        attacks[1] === first + 1
      ) {
        // 同一和弦先后露出的微弱泛音和主音只弹一次，保留最初的起拍。
        pattern[first] = pattern[first + 1]!
        strum[first] = strum[first + 1]!
        const position = inner.indexOf(first + 1)
        inner.splice(position, 1)
        inner.unshift(first + 1)
      }
      for (const j of inner.slice(0, Math.max(0, attacks.length - limit))) {
        strum[j] = !j || strum[j - 1] === 0 ? 0 : -1
        pattern[j] = 0
      }
    }
    // 省掉中间的经过音后，前后如果变成同一持续音，不再重复敲一次。
    let sounding = 0
    for (let j = 0; j < 8; j++) {
      if (!strum[j]) sounding = 0
      else if (pattern[j] && pattern[j] === sounding) {
        pattern[j] = 0
        strum[j] = -1
      } else if (pattern[j]) sounding = pattern[j]!
    }
    // 两个相邻频率在一个持续和弦里来回争夺最高峰。超过一次往返时
    // 保留首个来回，后半拍让琴弦延续，避免只为伴奏强弱的变化来回敲键。
    const keys = pattern.flatMap((m, j) => (m ? [j] : []))
    if (keys.length === 5) {
      const [a, b, c, d, e] = keys as [number, number, number, number, number]
      if (
        !replies.has(d) &&
        !replies.has(e) &&
        pattern[a] === pattern[c] &&
        pattern[c] === pattern[e] &&
        pattern[b] === pattern[d] &&
        Math.abs(pattern[a]! - pattern[b]!) <= 2
      ) {
        for (const j of [d, e]) {
          pattern[j] = 0
          strum[j] = strum[j - 1] === 0 ? 0 : -1
        }
      }
    }
    return { strum, pattern, carry: 0 }
  })
}

// 间奏既可能没人唱，也可能再次出现开头的弱人声采样。后者额外要求和声走向
// 与前奏相符，不能把一两个换气、安静的主歌判成器乐段。
export function instrumentalBars(
  voice: Float32Array,
  step: number,
  symbols: string[],
  opening: number,
) {
  const width = step * 8 * analysisRate
  const energy = symbols.map((_, i) => {
    let sum = 0
    const end = Math.min(voice.length, Math.round((i + 1) * width))
    for (let j = Math.round(i * width); j < end; j++) sum += voice[j]! ** 2
    return Math.sqrt(sum / width)
  })
  const level = energy.slice().sort((a, b) => a - b)[Math.floor(energy.length * 0.7)]!
  const sections = symbols.map((_, i): string => (i < opening ? '前奏' : ''))
  // 弱起进唱所在小节的平均音量很低。将完全没人唱的连续小节单独识别，
  // 否则只要末尾挨着一个弱起，整段间奏就会被当成唱段。
  function reprisesOpening(start: number, length: number) {
    if (opening < 3) return false
    for (let j = 0; j < opening; j++) {
      let same = 0
      for (let k = 0; k < length; k++) if (symbols[start + k] === symbols[(j + k) % opening]) same++
      if (same >= Math.max(3, length * 0.7)) return true
    }
    return false
  }
  for (const threshold of [0.62, 0.18]) {
    const quiet = (i: number) => energy[i]! < level * threshold
    for (let i = opening + 1; i < energy.length; i++) {
      if (!quiet(i)) continue
      const start = i
      while (i < energy.length && quiet(i)) i++
      const length = i - start
      const ending = i === energy.length
      if (length < (ending ? 2 : 3)) continue
      if (threshold === 0.62 && !reprisesOpening(start, length)) continue
      if (sections[start]) continue
      sections.fill(ending ? '尾奏' : '间奏', start, i)
    }
  }
  return sections
}
