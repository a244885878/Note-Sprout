// 独立线程只接收已解码的声道。所有运行文件均从站点自身的静态目录加载。
import * as ort from './engine/ort.wasm.min.mjs'
import { DemucsProcessor, prepareModelInput } from './engine/processor.js'
import { CONSTANTS } from './engine/constants.js'
import { fft, ifft, getHannWindow } from './engine/fft.js'
import { loadEngine, preparePitch } from './model.mjs?v=3'
import { detectSinging } from './pitch/singing.mjs?v=4'
import { silentWindow, spectrumReader, stemWindows } from './stem-windows.mjs?v=1'

const post = (progress) => globalThis.postMessage({ progress })
const {
  TRAINING_SAMPLES: size,
  MODEL_SPEC_BINS: bins,
  MODEL_SPEC_FRAMES: frames,
  SEGMENT_OVERLAP: overlap,
} = CONSTANTS
const stride = Math.floor(size * (1 - overlap))

async function loadSession() {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('./engine/', import.meta.url).href
  const [model, runtime] = await loadEngine((progress, received, total) =>
    globalThis.postMessage({ progress, received, total }),
  )
  ort.env.wasm.wasmBinary = runtime
  const engine = new DemucsProcessor({ ort, sessionOptions: { executionProviders: ['wasm'] } })
  return { session: await engine.loadModel(model), runtime }
}

async function separate(session, left, right, mode) {
  const output = stemWindows(left, right, mode, size, stride)
  const read = spectrumReader(CONSTANTS, ifft, getHannWindow)
  const count = Math.ceil(left.length / stride)
  for (let start = 0; start < left.length; start += stride) {
    const end = Math.min(start + size, left.length)
    const a = left.subarray(start, end),
      b = right.subarray(start, end)
    const progress = 14 + Math.floor((82 * (1 + start / stride)) / count)
    if (silentWindow(a, b)) {
      // 空段同样要参与重叠和归一化。共用左声道的零值，不改变后续样本位置。
      output.append(start, () => a)
      post(progress)
      continue
    }
    const { waveform, magSpec } = prepareModelInput(a, b)
    const feeds = {
      [session.inputNames[0]]: new ort.Tensor('float32', waveform, [1, 2, size]),
      [session.inputNames[1]]: new ort.Tensor('float32', magSpec, [1, 4, bins, frames]),
    }
    let tensors = []
    try {
      tensors = Object.values(await session.run(feeds))
      const time = tensors.find((t) => t.dims.length === 4 && t.dims[2] === 2)?.data
      const freq = tensors.find((t) => t.dims.length === 5 && t.dims[2] === 4)?.data
      if (time?.length !== 8 * size || freq?.length !== 16 * bins * frames)
        throw new Error('分轨窗口不完整。')
      output.append(start, (k) => {
        const mixed = read(freq, k)
        for (let j = 0; j < size; j++) mixed[j] = time[k * size + j] + mixed[j]
        return mixed
      })
    } finally {
      for (const tensor of [...Object.values(feeds), ...tensors]) tensor.dispose()
    }
    post(progress)
  }
  return output
}

globalThis.onmessage = async ({ data: { left, right, mode = 'song' } }) => {
  try {
    if (silentWindow(left, right)) {
      globalThis.postMessage({ error: 'silent' })
      return
    }
    // 推理会长时间占用线程，先启动音高和自动分类所需的下载。
    const collectPitch = preparePitch(mode === 'auto')
    const { session, runtime } = await loadSession()
    post(14)
    let output
    try {
      output = await separate(session, left, right, mode)
    } finally {
      await session.release()
    }
    const tracks = output.tracks
    const { classifier, ...pitch } = await collectPitch(() => post(96))
    const instrumental =
      mode === 'instrumental' ||
      (mode === 'auto' && !(await detectSinging(tracks, ort, fft, getHannWindow, classifier)))
    const { wav, bed, center } = output.finish(instrumental)
    // 分类完成后移交同一份 WASM，避免下一线程再等一次冷缓存下载。
    const resources = { ...pitch, runtime }
    globalThis.postMessage({ ...tracks, wav, bed, center, resources }, [
      ...Object.values(resources),
      ...Object.values(tracks).map((track) => track.buffer),
      wav,
      ...(bed ? [bed.buffer] : []),
      ...(center ? [center.buffer] : []),
    ])
  } catch {
    globalThis.postMessage({ error: true })
  }
}
