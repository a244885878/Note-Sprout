// 对应 prepare-voice.mjs 的模型摘要和分块大小。只在真正需要分轨时加载。
const version = 'e5e425c17683f163'
// 构建时只重排首片中的注意力计算，余下的权重分片沿用原缓存。
export const voiceDigests = [
  '3be57f9a7937fe19b683164a43289eb486dd420a1eae35c53f8de3209eb9d560',
  '3c3dd63a803a12f7ec82dbca1f9f160d3740980b2206678798d57653d3b053b2',
  'c0669357d14a162699aec001ca0b923b237acd0c4db386892612ec5180e31dad',
  '515f7ecb412e36c1b8f58e33d4e903d91d680f8d0db484cf3c165673665bebd5',
  '09d2ef2399eabd1d733eb837ae22af703ed0c83b6ff6a031447454d4f5174539',
  'eb1d424531328fe5e8872aa5ad5af1a364da89e1aba8e77ec3bad6945b857cd8',
  '94ff134302ebced163416e1c4a32556b50a901744f51ee8160c9be780a0ef550',
  'c4dbea0d12a82f8d31a7cc3ccd11f2b4de436f24194c4e4811ae350ceda76f0c',
  'b3ee6475320c6b37775a33cdb365b0dc296b6ecf243f2e9be0293537412cb5c3',
  'beee9fc3148cc9b475efd16d6bbf1463c46a64cf9e298bcdd8d600311e98c5a6',
  '0d06ed2a174cc772d0ed90bb3487b4e34530fb0ca227e87404f026b496b590b2',
]
const firstVersion = voiceDigests[0].slice(0, 16)
const bytes = 180534758
const chunkSize = 16 * 1024 * 1024

const runtimeBytes = 14848852
export const runtimeDigest = '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'

// HTTPS 和本机页面检查实际内容，兼容没有 Web Crypto 的局域网预览。
async function valid(data, digest) {
  if (!globalThis.crypto?.subtle) return true
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') === digest
}

// 每个分片只写自己的区间。重试仍有流量，但不重复计算同一段的字节数。
async function read(url, target, verify, { receive, signal } = {}) {
  let peak = 0
  for (const cache of ['force-cache', 'reload']) {
    try {
      const response = await fetch(url, { cache, signal })
      // 静态站更新时也可能命中旧的缺失响应。绕过缓存核实一次。
      if (!response.ok || !response.body) continue
      const reader = response.body.getReader()
      let offset = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          if (offset === target.length && (await verify(target))) return
          break
        }
        if (!value.length) continue
        if (offset + value.length > target.length) {
          await reader.cancel()
          break
        }
        target.set(value, offset)
        offset += value.length
        receive?.(Math.max(0, offset - peak))
        peak = Math.max(peak, offset)
      }
    } catch (error) {
      if (signal?.aborted || cache === 'reload') throw error
    }
  }
  throw new Error('分轨资源不完整')
}

// 直接写入最终位置，不保留 11 份中间缓冲区。一个分片失败只重试该片。
export async function loadModel(post, total = bytes, size = chunkSize, digests = voiceDigests) {
  const model = new Uint8Array(total)
  let next = 0,
    received = 0
  function receive(count) {
    received += count
    post(Math.min(11, Math.floor((12 * received) / total)), received)
  }
  async function download() {
    while (next * size < total) {
      const index = next++
      const offset = index * size
      const url = './engine/voice-' + index + '.bin?v=' + (index === 0 ? firstVersion : version)
      await read(
        url,
        model.subarray(offset, offset + size),
        (data) => valid(data, digests[index]),
        { receive },
      )
    }
  }
  await Promise.all(Array.from({ length: 4 }, download))
  post(12, total)
  return model.buffer
}

export async function loadRuntime(post, size = runtimeBytes, digest = runtimeDigest) {
  const wasm = new Uint8Array(size)
  let received = 0
  const verify = (data) =>
    data[0] === 0 && data[1] === 97 && data[2] === 115 && data[3] === 109 && valid(data, digest)
  const url = new URL('./engine/ort-wasm-simd-threaded.wasm?v=1.31.1', import.meta.url).href
  await read(url, wasm, verify, {
    receive(count) {
      received += count
      post?.(received)
    },
  })
  return wasm.buffer
}

const pitchFiles = {
  swift: [
    'swift-f0-0.3.0.onnx',
    135090,
    '6385e8c2ebc3872e82c9ff5946228de44cd3be77a750ea53698b7dbfe94b0a22',
  ],
  basic: [
    'basic-pitch-0.4.0.onnx',
    230444,
    '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec',
  ],
  classifier: [
    'yamnet-v1-int8.onnx',
    3344347,
    'f86ea2bd300ab054675532a1c7dd27a24ffa18f15dedee1ea711f887630a513c',
  ],
}

export async function loadPitch(name, options) {
  const [file, size, digest] = pitchFiles[name]
  const data = new Uint8Array(size)
  const url = new URL('./pitch/' + file, import.meta.url).href
  await read(url, data, (part) => valid(part, digest), options)
  return data.buffer
}

// 音高模型共约 366 KB。仅自动模式另取歌声分类器。分轨结束后才开始
// 计算停传时间，单项缺失不影响其他模型，后续线程不重读损坏的缓存。
export function preparePitch(auto = false, onReceive) {
  const names = auto ? ['swift', 'basic', 'classifier'] : ['swift', 'basic']
  const available = {}
  const controller = new AbortController()
  let timer, notify
  const expire = () => controller.abort()
  function receive(count) {
    onReceive?.(count)
    if (timer === undefined) return
    clearTimeout(timer)
    timer = setTimeout(expire, 10000)
    notify?.()
  }
  const ready = Promise.allSettled(
    names.map(async (name) => {
      available[name] = await loadPitch(name, { signal: controller.signal, receive })
    }),
  )
  return async (onActivity) => {
    notify = onActivity
    timer = setTimeout(expire, 10000)
    await ready
    clearTimeout(timer)
    return available
  }
}

// 主动恢复基础谱时，浏览器可能已回收分轨时的运行库。先补齐资源，再开始音高计时。
export async function retryPitch(post) {
  const total = runtimeBytes + pitchFiles.swift[1] + pitchFiles.basic[1]
  let last = -Infinity,
    weights = 0,
    engine = 0
  function report() {
    const now = performance.now()
    if (now - last < 500) return
    last = now
    post({ received: weights + engine, total })
  }
  const collect = preparePitch(false, (count) => {
    weights += count
    report()
  })
  const runtime = await loadRuntime((received) => {
    engine = received
    report()
  })
  const pitch = await collect()
  if (!pitch.swift) throw new Error('人声音高模型不可用')
  post({ ready: true })
  return { ...pitch, runtime }
}

// 仅有新流量时续期。慢网也能看到下载量，停传时仍由主线程按原时限终止。
export async function loadEngine(post) {
  const total = bytes + runtimeBytes
  let model = 0,
    runtime = 0,
    last = -1,
    sent = performance.now()
  function report() {
    const received = model + runtime
    const progress = Math.min(11, Math.floor((12 * received) / total))
    const now = performance.now()
    if (last === progress && now - sent < 1000) return
    last = progress
    sent = now
    post(progress, received, total)
  }
  const result = await Promise.all([
    loadModel((_, n) => {
      model = n
      report()
    }),
    loadRuntime((n) => {
      runtime = n
      report()
    }),
  ])
  post(12, total, total)
  return result
}
