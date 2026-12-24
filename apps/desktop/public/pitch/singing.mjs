// YAMNet v1（Apache-2.0）。只读分轨的 8 kHz 单声道，不读文件名、标签或歌词。
// 0.975 秒包含 96 个 25 ms 窗，步长 10 ms。全曲分段选最清楚的部分，
// 从中取最多 32 窗。长前奏、尾奏以及安静处的少量串音不能独自决定分类。
const size = 7800
export function vocalWindows({ voice, harmony, rhythm, bass }) {
  const frames = []
  let max = 0
  for (let start = 0; start + size <= voice.length; start += size) {
    let lead = 0,
      bed = 0
    for (let i = start; i < start + size; i++) {
      lead += voice[i] ** 2
      bed += harmony[i] ** 2 + bass[i] ** 2 + rhythm[i] ** 2
    }
    max = Math.max(max, lead + bed)
    frames.push({ start, lead, share: lead / Math.max(1e-12, lead + bed) })
  }
  const selected = new Map()
  for (const frame of frames) {
    if (frame.lead < Math.max(1e-6 * size, max * 0.0005) || frame.share < 0.016) continue
    const group = Math.floor((32 * frame.start) / voice.length)
    const current = selected.get(group)
    if (!current || frame.lead * frame.share > current.lead * current.share)
      selected.set(group, frame)
  }
  return [...selected.values()]
}

// 擦弦和明亮的管乐也有高过零率。只在已达到响度和高频门限的 20 ms
// 窗里核对自相关。周期性强的声音不能单独作为清辅音的证据。
function periodic(voice, start) {
  for (let lag = 6; lag <= 48; lag++) {
    let a = 0,
      b = 0,
      cross = 0
    for (let i = start + lag; i < start + 160; i++) {
      const x = voice[i]
      const y = voice[i - lag]
      a += x * x
      b += y * y
      cross += x * y
    }
    if (cross * cross > 0.25 * a * b) return true
  }
  return false
}

// 连弓、揉弦也可能有很高的歌唱概率。另找短暂清辅音和气口，连续的
// 高频声只算一次。按独立声部音量设门限，不能把几乎无声的底噪算成咬字。
export function consonants(voice, windows, includePitched = false) {
  const floor = Math.max(1e-6, ...windows.map((w) => (w.lead / size) * 0.0016))
  let last = -1000,
    count = 0
  for (let j = 0; j + 160 <= voice.length; j += 160) {
    let power = 0,
      change = 0,
      crossings = 0
    for (let i = j; i < j + 160; i++) {
      const sample = voice[i],
        prior = voice[i - 1] ?? sample
      power += sample ** 2
      change += (sample - prior) ** 2
      if (sample * prior < 0) crossings++
    }
    if (power < floor * 160 || change < power * 1.6 || crossings < 70) continue
    if (!includePitched && periodic(voice, j)) continue
    if (j - last > 800) count++
    last = j
  }
  return count
}

export function hasSinging(windows, labels, attacks, candidates = attacks) {
  if (windows.length < 2) return false
  // 一次弓擦声或泄漏的镲片声不足以确认有人唱。短片段仍允许少量咬字。
  const minimum = Math.max(windows.length < 5 ? 1 : 2, Math.ceil(windows.length / 10))
  // 分类模型不可用时只信任跨片段、相对伴奏足够突出的独立声部。
  if (!labels)
    return (
      attacks >= minimum &&
      windows.filter((w) => w.share >= 0.12).length >= Math.min(3, windows.length)
    )
  let votes = 0,
    speechVotes = 0,
    choirVotes = 0,
    clear = false
  for (let i = 0; i < windows.length; i++) {
    const { share } = windows[i]
    // 第一个输出是说话声。孤立对白、鼓声和一次高分不算整首有人演唱。
    const speech = labels[11 * i]
    let song = 0
    for (let j = 1; j < 11; j++) song = Math.max(song, labels[11 * i + j])
    if (speech >= 0.75 || song >= 0.4) clear = true
    if (speech >= 0.33) speechVotes++
    if (Math.max(labels[11 * i + 2], labels[11 * i + 9]) > 0.28) choirVotes++
    if (song >= 0.12 || (song >= 0.043 && share >= 0.05) || (speech >= 0.3 && share >= 0.08))
      votes++
  }
  const required = Math.max(2, Math.ceil(windows.length * 0.12))
  // 短句里咬字很少。多个片段支持且至少有一次明确的人声判断时，
  // 允许有周期成分的候选参与计数。单独一次高分仍不足以决定分类。
  const short = windows.length <= 8 && clear && votes >= windows.length / 2
  const articulated = attacks >= minimum || (short && candidates >= minimum)
  return votes >= required && (articulated || speechVotes >= required || choirVotes >= required)
}

// 模型的三角滤波器均匀分布在 mel 尺度上。同一频点只影响相邻两列。
function melFilters() {
  const mel = (hz) => Math.log1p(hz / 700)
  const base = mel(125),
    step = (mel(7500) - base) / 65
  const filters = []
  for (let i = 1; i <= 256; i++) {
    const value = (mel((i * 16000) / 512) - base) / step
    const index = Math.floor(value)
    if (index < 0 || index > 64) continue
    filters.push({ i, index, weight: value - index })
  }
  return filters
}

export function features(voice, windows, fft, getHannWindow) {
  const hann = getHannWindow(400)
  const filters = melFilters()
  const block = new Float32Array(windows.length * 96 * 64)
  const x = new Float32Array(512),
    real = new Float32Array(512),
    imaginary = new Float32Array(512)
  let pos = 0
  for (const { start } of windows) {
    for (let frame = 0; frame < 96; frame++) {
      for (let i = 0, j = start + 80 * frame; i < 400; i += 2, j++) {
        x[i] = voice[j] * hann[i]
        x[i + 1] = (voice[j] + (voice[j + 1] ?? voice[j])) * 0.5 * hann[i + 1]
      }
      fft(real, imaginary, x, 512)
      for (const { i, index, weight } of filters) {
        const magnitude = Math.sqrt(real[i] ** 2 + imaginary[i] ** 2)
        if (index > 0) block[pos + index - 1] += magnitude * (1 - weight)
        if (index < 64) block[pos + index] += magnitude * weight
      }
      for (let j = pos; j < pos + 64; j++) block[j] = Math.log(block[j] + 0.001)
      pos += 64
    }
  }
  return block
}

// 模型仅供自动模式使用。趁分离声部时并行下载，取消分析会随 Worker 一起停止。
// 只预取权重，等分轨模型释放内存后再实例化分类器。
export async function loadClassifier() {
  try {
    const url = new URL('yamnet-v1-int8.onnx', import.meta.url)
    const response = await fetch(url, { cache: 'force-cache', signal: AbortSignal.timeout(120000) })
    if (response.ok) return await response.arrayBuffer()
  } catch {
    // 缺少可选分类器时仍可依据分轨特征判断。
  }
}

export async function detectSinging(stems, ort, fft, getHannWindow, weights) {
  const windows = vocalWindows(stems)
  if (!windows.length) return false
  const attacks = consonants(stems.voice, windows)
  let session
  try {
    const bytes = await (weights ?? loadClassifier())
    if (!bytes) return hasSinging(windows, undefined, attacks)
    session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['wasm'],
    })
    const labels = new Float32Array(11 * windows.length)
    for (let i = 0; i < windows.length; i += 8) {
      const group = windows.slice(i, i + 8)
      const patches = new ort.Tensor('float32', features(stems.voice, group, fft, getHannWindow), [
        group.length,
        1,
        96,
        64,
      ])
      const { probability } = await session.run({ patches })
      labels.set(probability.data, 11 * i)
      probability.dispose()
      patches.dispose()
    }
    const candidates = windows.length <= 8 ? consonants(stems.voice, windows, true) : attacks
    return hasSinging(windows, labels, attacks, candidates)
  } catch {
    return hasSinging(windows, undefined, attacks)
  } finally {
    await session?.release()
  }
}
