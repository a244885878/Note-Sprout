// 对应 prepare-voice.mjs 的模型摘要和分块大小。只在真正需要分轨时加载。
const version = 'e5e425c17683f163'
const bytes = 180534758
const chunkSize = 16 * 1024 * 1024

async function read(url, valid) {
  for (const cache of ['force-cache', 'reload']) {
    try {
      const response = await fetch(url, { cache })
      if (response.ok) {
        const chunk = new Uint8Array(await response.arrayBuffer())
        if (valid(chunk)) return chunk
      } else if (response.status === 404) break
    } catch (error) {
      if (cache === 'reload') throw error
    }
  }
  throw new Error('分轨资源不完整')
}

// 直接写入最终位置，不保留 11 份中间缓冲区。一个分片失败只重试该片。
export async function loadModel(post, total = bytes, size = chunkSize) {
  const model = new Uint8Array(total)
  let next = 0,
    received = 0
  async function download() {
    while (next * size < total) {
      const index = next++
      const offset = index * size
      const url = './engine/voice-' + index + '.bin?v=' + version
      const chunk = await read(url, (data) => data.length === Math.min(size, total - offset))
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
