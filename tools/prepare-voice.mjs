import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const url =
  'https://huggingface.co/timcsy/demucs-web-onnx/resolve/92e33df61cfc9eb820272aaa62d2ef6dcf4d950d/htdemucs_embedded.onnx'
const digest = 'e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077'
async function download() {
  const response = await fetch(url, { signal: AbortSignal.timeout(600000) })
  if (!response.ok)
    throw new Error('无法下载分轨模型，也可以把已下载的 ONNX 文件路径作为参数传入。')
  return Buffer.from(await response.arrayBuffer())
}
const model = process.argv[2] ? await readFile(process.argv[2]) : await download()
if (createHash('sha256').update(model).digest('hex') !== digest)
  throw new Error('分轨模型版本或内容不匹配，请检查文件。')
const out = 'apps/desktop/public/engine'
await mkdir(out, { recursive: true })
const size = 16 * 1024 * 1024
for (let i = 0; i * size < model.length; i++)
  await writeFile(join(out, 'voice-' + i + '.bin'), model.subarray(i * size, (i + 1) * size))
for (const name of ['processor.js', 'fft.js', 'constants.js'])
  await copyFile('node_modules/demucs-web/src/' + name, join(out, name))
for (const name of [
  'ort.wasm.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
])
  await copyFile('node_modules/onnxruntime-web/dist/' + name, join(out, name))
await copyFile('node_modules/demucs-web/LICENSE', join(out, 'demucs-web.txt'))
for (const name of ['ort.txt', 'demucs.txt'])
  await copyFile('tools/voice-licenses/' + name, join(out, name))
await writeFile(
  join(out, 'sources.txt'),
  [
    url,
    'https://github.com/facebookresearch/demucs',
    'https://github.com/timcsy/demucs-web',
    'https://github.com/microsoft/onnxruntime',
  ].join('\n'),
)
console.log('本地分轨资源已就绪。')
