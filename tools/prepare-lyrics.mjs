import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// 只在构建机准备一次。解包前核对上游归档，只取模型与字典，不发布示例音频。
const release = 'sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16'
const url =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/' + release + '.tar.bz2'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function download() {
  const res = await fetch(url, { signal: AbortSignal.timeout(300000) })
  if (!res.ok) throw new Error('无法下载中文对齐模型。可将本机的 tar.bz2 路径作为参数传入。')
  return Buffer.from(await res.arrayBuffer())
}
const archive = process.argv[2] ? await readFile(process.argv[2]) : await download()
if (sha(archive) !== '6a71c0cc442ba85ac1455ca23e4561e2a1ef18e55269a184a649d54e9cd0524c')
  throw new Error('歌词对齐模型版本或内容不匹配。')
const output = 'apps/desktop/public/engine'
await mkdir(output, { recursive: true })
function unpack(name, hash) {
  const content = execFileSync('tar', ['-xjOf', '-', release + '/' + name], {
    input: archive,
    maxBuffer: 70 * 1024 * 1024,
  })
  if (sha(content) !== hash) throw new Error('歌词对齐资源提取失败。')
  return content
}
const model = unpack(
  'model.int8.onnx',
  '32e5f17cc9a77d480f8d94bda97b7cc7a40965b6651b35385813f561a74129c8',
)
const tokens = unpack(
  'tokens.txt',
  '6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd',
)
const part = 16 * 1024 * 1024
for (let i = 0; i * part < model.length; i++)
  await writeFile(join(output, 'mandarin-' + i + '.bin'), model.subarray(i * part, (i + 1) * part))
await writeFile(join(output, 'mandarin-tokens.txt'), tokens)
console.log('歌词对齐资源已就绪。')
