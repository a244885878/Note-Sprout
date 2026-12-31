// 由解码器重采样，分析每帧只看相邻约 40 毫秒，保留原文件的时间原点。
export const analysisRate = 8000
const hop = 160
const maxLag = 125
const width = 200
const frame = width + maxLag
export type Onset = { midi: number; start: number; end: number }

// YIN 的累计均值归一化差分。找第一个足够稳定的周期，并在谷底作亚采样插值。
export function pitchAt(pcm: Float32Array, start: number, vocal = false) {
  if (pcm.length < frame) return 0
  start = Math.min(pcm.length - frame, Math.max(0, start))
  let candidate = 0,
    quality = 0.34
  let sum = 0
  let prior = Infinity
  let current = Infinity
  let left = 1
  let middle = 1
  for (let lag = 1; lag <= maxLag; lag++) {
    let difference = 0
    for (let i = start; i < start + width; i++) {
      const delta = pcm[i]! - pcm[i + lag]!
      difference += delta * delta
    }
    sum += difference
    const right = sum ? (difference * lag) / sum : 1
    if (
      lag >= (vocal ? 8 : 5) &&
      middle < (vocal ? quality : 0.23) &&
      left > middle &&
      middle <= right
    ) {
      const curvature = 2 * (2 * current - prior - difference)
      const shift = curvature ? (difference - prior) / curvature : 0
      const period = lag - 1 + Math.max(-0.5, Math.min(0.5, shift))
      candidate = 69 + 12 * Math.log2(analysisRate / (period * 440))
      if (!vocal || middle < 0.1) return candidate
      // 人声基频弱时，只有更长周期明显优于首个谷值才改判。
      quality = Math.min(middle * 0.45, middle - 0.09)
    }
    prior = current
    current = difference
    left = middle
    middle = right
  }
  return candidate
}

// 自动模式只对单音证据充分的录音省去分轨。分散取样，避免用一段独奏前奏代表整首歌。
export function clearSolo(left: Float32Array, right: Float32Array, rate: number) {
  const step = rate / analysisRate
  const length = Math.ceil(frame * step)
  const samples = Math.min(128, Math.floor(left.length / length))
  if (samples < 32 || left.length !== right.length) return false
  const pcm = new Float32Array(frame)
  const keys = new Set<number>()
  let active = 0,
    clear = 0
  for (let i = 0; i < samples; i++) {
    // 错开取样位置，避免每帧总是落在相同的拍点。
    const offset = Math.floor(
      ((i + ((i * 37) % samples) / samples) * (left.length - length)) / samples,
    )
    let power = 0
    for (let j = 0; j < frame; j++) {
      const start = offset + Math.floor(j * step)
      const end = offset + Math.floor((j + 1) * step)
      let sum = 0
      for (let k = start; k < end; k++) sum += left[k]! + right[k]!
      pcm[j] = sum / (2 * (end - start))
      power += pcm[j]! ** 2
    }
    if (power / frame < 0.00001) continue
    active++
    const midi = pitchAt(pcm, 0)
    if (!midi) continue
    // 和弦也可能存在共同周期。要求基频本身占大部分能量，不能只看音高检测是否有结果。
    const omega = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / analysisRate
    let x = 0,
      y = 0
    for (let j = 0; j < frame; j++) {
      x += pcm[j]! * Math.cos(omega * j)
      y += pcm[j]! * Math.sin(omega * j)
    }
    if (2 * (x * x + y * y) > 0.7 * frame * power) {
      keys.add(Math.round(midi))
      clear++
    }
  }
  return active >= samples / 3 && clear >= active * 0.9 && keys.size >= 3
}

function levels(pcm: Float32Array) {
  const rms = new Float32Array(Math.ceil(pcm.length / hop))
  let peak = 0
  for (let i = 0; i < rms.length; i++) {
    let power = 0
    const end = Math.min((i + 1) * hop, pcm.length)
    for (let j = i * hop; j < end; j++) power += pcm[j]! ** 2
    rms[i] = Math.sqrt(power / hop)
    peak = Math.max(peak, rms[i]!)
  }
  return { rms, floor: Math.max(0.0003, peak * 0.015) }
}

export function detectNotes(pcm: Float32Array) {
  if (pcm.length < frame) return []
  const { rms, floor } = levels(pcm)
  const keys = new Uint8Array(rms.length)
  for (let i = 0; i < keys.length; i++) {
    if (rms[i]! < floor) continue
    const start = Math.max(0, Math.min(i * hop - 60, pcm.length - frame))
    const midi = pitchAt(pcm, start)
    // 长音和轻微颤音允许小幅漂移，新起音仍按最近的半音计算。
    const prior = keys[i - 1] ?? 0
    keys[i] = Math.abs(midi - prior) < 0.65 ? prior : Math.round(midi)
  }

  // 桥接一个不稳定采样点。相同音高若先衰减再起音，仍当作两次按键。
  for (let i = 1; i < keys.length - 1; i++) {
    if (keys[i - 1] === keys[i + 1]) keys[i] = keys[i - 1]!
  }
  const notes: Onset[] = []
  let begin = 0
  for (let i = 1; i <= keys.length; i++) {
    const attack =
      i - begin >= 5 &&
      i + 1 < keys.length &&
      rms[i]! > 1.28 * rms[i - 1]! &&
      rms[i + 1]! > 1.55 * rms[i - 1]! &&
      rms[i - 2]! > 1.35 * rms[i - 1]!
    if (keys[i] === keys[begin] && !attack) continue
    if (keys[begin] && i - begin >= 4) {
      const start = (begin * hop) / analysisRate
      const end = Math.min(i * hop, pcm.length) / analysisRate
      const midi = keys[begin]!
      notes.push({ midi, start, end })
    }
    begin = i
  }
  return notes
}
