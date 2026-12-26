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

async function read(url, valid) {
  for (const cache of ['force-cache', 'reload']) {
    try {
      const response = await fetch(url, { cache })
      if (response.ok) {
        const chunk = new Uint8Array(await response.arrayBuffer())
        if (await valid(chunk)) return chunk
      } else if (response.status === 404) break
    } catch (error) {
      if (cache === 'reload') throw error
    }
  }
  throw new Error('分轨资源不完整')
}

// 直接写入最终位置，不保留 11 份中间缓冲区。一个分片失败只重试该片。
export async function loadModel(post, total = bytes, size = chunkSize, digests = voiceDigests) {
  const model = new Uint8Array(total)
  let next = 0,
    received = 0
  async function download() {
    while (next * size < total) {
      const index = next++
      const offset = index * size
      const url = './engine/voice-' + index + '.bin?v=' + (index === 0 ? firstVersion : version)
      const chunk = await read(url, async (data) => {
        if (data.length !== Math.min(size, total - offset)) return false
        // HTTPS 和本机页面检查实际内容，兼容没有 Web Crypto 的局域网预览。
        if (!globalThis.crypto?.subtle) return true
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
        return (
          Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') === digests[index]
        )
      })
      model.set(chunk, offset)
      received += chunk.length
      post(Math.round((12 * received) / total))
    }
  }
  await Promise.all(Array.from({ length: 4 }, download))
  return model.buffer
}

export async function loadRuntime() {
  const wasm = await read(
    './engine/ort-wasm-simd-threaded.wasm?v=1.31.1',
    (data) => data[0] === 0 && data[1] === 97 && data[2] === 115 && data[3] === 109,
  )
  return wasm.buffer
}
