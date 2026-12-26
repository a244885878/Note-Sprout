// 使用 demucs-web 1.0.2 的分帧、窗函数与频谱布局，许可见 engine/demucs-web.txt。
// 读取频谱时一次逆变换一个声道，避免每段再复制四份立体声复频谱。
export function spectrumReader(constants, ifft, getHannWindow) {
  const {
    FFT_SIZE: size,
    HOP_SIZE: hop,
    TRAINING_SAMPLES: width,
    MODEL_SPEC_BINS: bins,
    MODEL_SPEC_FRAMES: frames,
  } = constants
  const gain = Math.sqrt(size),
    window = getHannWindow(size)
  const real = new Float32Array(size),
    imag = new Float32Array(size)
  const out = new Float32Array(size),
    phase = new Float32Array(size)
  const level = new Float32Array(width),
    audio = new Float32Array(width)
  const pad = size / 2 + 3 * Math.floor(hop / 2)
  // 前后各两帧零填充也参与归一化，整首歌的每个声道共用相同分母。
  for (let f = 0; f < frames + 4; f++) {
    const start = f * hop - pad
    for (let i = Math.max(0, -start); i < size && start + i < width; i++)
      level[start + i] += window[i] * window[i]
  }
  return (spectrum, channel) => {
    audio.fill(0)
    const plane = bins * frames
    for (let f = 0; f < frames; f++) {
      const offset = channel * 2 * plane + f
      real[0] = spectrum[offset]
      imag[0] = spectrum[offset + plane]
      // Nyquist 点保持为零。另一半频谱按共轭对称展开。
      for (let k = 1; k < bins; k++) {
        real[size - k] = real[k] = spectrum[offset + k * frames]
        imag[k] = spectrum[offset + plane + k * frames]
        imag[size - k] = -imag[k]
      }
      ifft(out, phase, real, imag, size)
      const start = (f + 2) * hop - pad
      for (let i = Math.max(0, -start); i < size && start + i < width; i++)
        audio[start + i] += out[i] * window[i] * gain
    }
    for (let j = 0; j < width; j++) if (level[j] > 1e-8) audio[j] /= level[j]
    return audio
  }
}

const rate = 44100
const lowRate = 8000
const pcm = (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767)

function wave(frames) {
  const bytes = new DataView(new ArrayBuffer(44 + frames * 4))
  const label = (at, word) => {
    for (let i = 0; i < word.length; i++) bytes.setUint8(at + i, word.charCodeAt(i))
  }
  label(0, 'RIFF')
  bytes.setUint32(4, bytes.byteLength - 8, true)
  label(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 2, true)
  bytes.setUint32(24, rate / 2, true)
  bytes.setUint32(28, rate * 2, true)
  bytes.setUint16(32, 4, true)
  bytes.setUint16(34, 16, true)
  label(36, 'data')
  bytes.setUint32(40, frames * 4, true)
  return bytes
}

// 两种输出采样率每 20 ms 同时回到整数边界（882 → 160 / 441）。
// 每次只提交此界限以前的样本，奇数步长、最后不足一窗也不丢左右声道或尾音。
const alignment = 882

// 只跳过整窗的数字静音。极轻的尾音、单侧声道和边界上的一个样本都要保留。
export function silentWindow(left, right) {
  for (let i = 0; i < left.length; i++) if (left[i] !== 0 || right[i] !== 0) return false
  return true
}

export function stemWindows(left, right, mode, size, stride) {
  const total = left.length,
    frames = Math.floor(total / 2)
  const input = [left, right],
    bytes = wave(frames)
  const bed = mode === 'song' ? undefined : new Int16Array(frames * 2)
  const center = bed && new Int16Array(frames)
  const parts = Array.from({ length: 8 }, () => new Float32Array(size + alignment))
  const weights = new Float32Array(size + alignment),
    fade = new Float32Array(size)
  const mono = Array.from(
    { length: 4 },
    () => new Float32Array(Math.floor((total * lowRate) / rate)),
  )
  const [rhythm, bass, harmony, voice] = mono
  let base = 0

  function downsample(n) {
    const first = (base * lowRate) / rate
    const count = Math.floor((n * lowRate) / rate)
    for (let t = 0; t < 4; t++) {
      const a = parts[t * 2],
        b = parts[t * 2 + 1]
      let from = 0
      for (let i = 0; i < count; i++) {
        const end = Math.floor(((i + 1) * rate) / lowRate)
        let value = 0
        for (let j = from; j < end; j++) value += a[j] + b[j]
        mono[t][first + i] = value / (2 * (end - from))
        from = end
      }
    }
  }

  function record(n) {
    for (let k = 0; k < 2; k++) {
      const other = parts[4 + k],
        v = parts[6 + k],
        a = input[k]
      for (let j = 0; j + 1 < n; j += 2) {
        const i = base + j
        if (mode !== 'instrumental')
          bytes.setInt16(44 + 2 * (i + k), pcm((a[i] + a[i + 1] - v[j] - v[j + 1]) / 2), true)
        if (bed) bed[i + k] = pcm((other[j] + other[j + 1] + v[j] + v[j + 1]) / 2)
      }
    }
    if (center) {
      const a = parts[6],
        b = parts[7]
      for (let j = 0; j + 1 < n; j += 2)
        center[(base + j) / 2] = pcm((a[j] + a[j + 1] + b[j] + b[j + 1]) / 4)
    }
  }

  function append(start, channel) {
    const length = Math.min(size, total - start),
      offset = start - base
    const until =
      start + stride >= total ? total : Math.floor((start + stride) / alignment) * alignment
    const n = until - base
    for (let i = 0; i < length; i++) {
      fade[i] = Math.min(i / (stride * 0.5), (length - i) / (stride * 0.5), 1)
      weights[offset + i] += fade[i]
    }
    for (let k = 0; k < parts.length; k++) {
      const samples = channel(k),
        dest = parts[k]
      for (let i = 0; i < length; i++) dest[offset + i] += samples[i] * fade[i]
      for (let i = 0; i < n; i++) if (weights[i] > 0) dest[i] /= weights[i]
    }
    downsample(n)
    record(n)
    // 仅保留还会与下一窗口重叠的范围。
    for (const a of [...parts, weights]) {
      a.copyWithin(0, n)
      a.fill(0, a.length - n)
    }
    base = until
  }

  function finish(instrumental) {
    if (base !== total) throw new Error('分轨音频不完整。')
    const wav = bytes.buffer
    if (!instrumental) return { wav }
    // 自动模式要等整首歌分类后才能决定是否保留完整原音。
    for (let k = 0; k < 2; k++) {
      const a = input[k]
      for (let i = 0; i + 1 < total; i += 2)
        bytes.setInt16(44 + 2 * (i + k), pcm((a[i] + a[i + 1]) / 2), true)
    }
    return { wav, bed, center: voice.some((v) => Math.abs(v) > 0.01) ? center : undefined }
  }
  return { append, tracks: { voice, rhythm, bass, harmony }, finish }
}
