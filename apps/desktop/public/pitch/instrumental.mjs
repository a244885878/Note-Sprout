// 复用分轨引擎的 FFT。逐窗叠加，不保留整首频谱，也不改变录音的采样原点。
import { fft, getHannWindow, ifft } from '../engine/fft.js'

function filter(count, size, hop, sample, process) {
  const output = new Float32Array(count)
  const window = getHannWindow(size)
  const channel = () => new Float32Array(size)
  const mid = channel(),
    side = channel(),
    mr = channel(),
    mi = channel(),
    sr = channel(),
    si = channel()
  // 周期 Hann 窗分析与合成各一次。覆盖完整，包括开头和尾端的半窗。
  const scale = (8 * hop) / (3 * size)
  for (let start = hop - size; start < count; start += hop) {
    const a = Math.max(0, -start),
      b = Math.min(size, count - start)
    mid.fill(0)
    side.fill(0)
    sample(mid, side, window, a, b, start)
    fft(mr, mi, mid, size)
    fft(sr, si, side, size)
    if (!process(start + size / 2, mr, mi, sr, si)) continue
    for (let k = 1; k < size / 2; k++) {
      mr[size - k] = mr[k]
      mi[size - k] = -mi[k]
    }
    ifft(mid, side, mr, mi, size)
    for (let j = a; j < b; j++) output[j + start] += scale * window[j] * mid[j]
  }
  return output
}

export function focus(pcm, stereo) {
  const size = 1024
  const sample = (mid, side, win, a, b, start) => {
    for (let i = a; i < b; i++) {
      const at = start + i
      const j = Math.floor((at * 22050) / 8000) * 2
      const k = Math.floor(((at + 1) * 22050) / 8000) * 2
      let diff = 0
      for (let p = j; p < k; p += 2) diff += stereo[p] - stereo[p + 1]
      mid[i] = pcm[at] * win[i]
      side[i] = (win[i] * diff) / (32767 * (k - j))
    }
  }
  // 人耳容易跟随的旋律通常较集中。只对分析信号压低两侧的和弦和低频，
  // 留一部分宽声像乐器。单声道、独奏偏在一侧时用未经抑制的证据。
  const focused = filter(pcm.length, size, 256, sample, (_, mr, mi, sr, si) => {
    for (let k = 0; k <= size / 2; k++) {
      const ratio = (sr[k] ** 2 + si[k] ** 2) / (mr[k] ** 2 + mi[k] ** 2 + 0.0026)
      const gain = (0.12 + 0.88 / (1 + (ratio / 0.052) ** 1.6)) * (k < 14 ? 0.25 : 1)
      mr[k] *= gain
      mi[k] *= gain
    }
    return true
  })
  let original = 0,
    target = 0
  for (let i = 0; i < pcm.length; i += 4) {
    original += pcm[i] ** 2
    target += focused[i] ** 2
  }
  return target < original * 0.065 ? pcm : focused
}

// 只减掉主奏所在声部中与旋律同时出现的谐波。鼓、贝斯不进掩码。
// 两声道减去同一份中心声像，原录音的左右声场和没有主奏的休止原样保留。
export function subtractLead(wav, stereo, notes, flexible, foreground) {
  const size = 4096,
    rate = 22050
  const bins = size / 2 + 1
  const direct = new Float32Array(size),
    real = new Float32Array(size),
    imag = new Float32Array(size)
  const power = new Float32Array(bins),
    lateral = new Float32Array(bins)
  const sample = (mid, side, win, a, b, start) => {
    if (foreground) direct.fill(0)
    for (let i = a; i < b; i++) {
      const j = (start + i) * 2
      if (foreground) direct[i] = win[i] * foreground[start + i]
      mid[i] = (stereo[j] + stereo[j + 1]) * 0.5 * win[i]
      side[i] = (stereo[j] - stereo[j + 1]) * 0.5 * win[i]
    }
  }
  const mask = new Float32Array(bins)
  let head = 0,
    lastMatch = -1,
    recent = 0
  const removed = filter(stereo.length / 2, size, 512, sample, (middle, mr, mi, sr, si) => {
    const time = middle / rate
    while (notes[head] && notes[head].end + 0.38 < time) head++
    if (!notes[head] || notes[head].start > time + 0.076) {
      recent = 0
      return false
    }
    mask.fill(0)
    for (let i = head; i < notes.length && notes[i].start < time + 0.076; i++) {
      const { start, end, midi } = notes[i]
      const amount = Math.max(
        0,
        Math.min(1, (time - start + 0.076) / 0.035, (end - time + 0.38) / 0.19),
      )
      // 击弦的瞬态和弓弦的滑入比稳定音宽，提前覆盖，收音时渐退。
      const lift = Math.max(0, Math.min(1, 1 - Math.abs(time - start - 0.016) / 0.13))
      const bin = (size * 440 * 2 ** ((midi - 69) / 12)) / rate
      for (let n = 1; n <= 16 && bin * n < size * 0.41; n++) {
        const center = bin * n
        const spread = Math.hypot(2.5 + 2.1 * lift, center * (flexible ? 0.049 : 0.015))
        const strength = amount / Math.max(1, 1 + (n - 6) * 0.008)
        const limit = Math.min(size / 2, Math.ceil(center + 3 * spread))
        for (let k = Math.max(1, Math.floor(center - 3 * spread)); k <= limit; k++) {
          const d = (k - center) / spread
          mask[k] = Math.max(mask[k], strength * Math.exp(-0.5 * d ** 4))
        }
      }
    }
    if (foreground) fft(real, imag, direct, size)
    let total = 0,
      aligned = 0,
      pitched = 0
    for (let k = 0; k < bins; k++) {
      power[k] = mr[k] ** 2 + mi[k] ** 2
      lateral[k] = sr[k] ** 2 + si[k] ** 2
      if (foreground) {
        const strength = real[k] ** 2 + imag[k] ** 2
        total += strength
        aligned += strength * mask[k]
        pitched += power[k] * mask[k]
      }
    }
    // 前景声部可能是擦弦或吹管。除了主奏在前景中所占的比例，还要
    // 核对前景能解释多少主奏能量，避免在弱串音处误消整个声部。
    const share = aligned / (1024 + pitched)
    const match = aligned / (1024 + total)
    const active = Math.min(
      1,
      Math.max(0, (share - 0.05) / 0.39),
      Math.max(0, (match - 0.06) / 0.35),
    )
    // 连续四帧吻合才允许短暂延续。这里只影响分轨，绝不补写谱面音符。
    if (active >= 0.83) {
      if (++recent >= 4) lastMatch = time
    } else recent = 0
    const trust = Math.min(1, Math.max(0, 1 - (time - lastMatch - 0.27) / 0.09))
    const directGain = Math.max(active, trust)
    // 保护两侧声像，先读取未修改的相邻频点再计算衰减，防止逐频点累积。
    for (let k = 0; k < bins; k++) {
      let side = 0,
        center = 1024
      for (let i = Math.max(0, k - 2); i <= Math.min(size / 2, k + 2); i++) {
        side += lateral[i]
        center += power[i]
      }
      const ratio = (0.16 * side) / center + (0.84 * lateral[k]) / (power[k] + 1024)
      const wide = Math.min(1, ratio / 0.155)
      const gain = mask[k] / (1 + ratio * 6 * wide * wide)
      mr[k] = mr[k] * gain * (1 - directGain) + real[k] * directGain
      mi[k] = mi[k] * gain * (1 - directGain) + imag[k] * directGain
    }
    return true
  })
  const samples = new Int16Array(wav, 44)
  for (let i = 0; i < removed.length; i++) {
    const j = i * 2
    const min = Math.max(samples[j], samples[j + 1]) - 32767
    const max = Math.min(samples[j], samples[j + 1]) + 32768
    const delta = Math.max(min, Math.min(max, Math.round(removed[i])))
    samples[j] -= delta
    samples[j + 1] -= delta
  }
  return wav
}
