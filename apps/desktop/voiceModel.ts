import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Plugin } from 'vite'

// 固定的 HTDemucs ONNX（tools/prepare-voice.mjs）。仅第一片包含运算图。
const source = '0689839efa9f3d63b4815e7ef6284869186ad708ea3e84a8b2186907648b7dc7'
const optimized = '3be57f9a7937fe19b683164a43289eb486dd420a1eae35c53f8de3209eb9d560'
const filename = 'engine/voice-0.bin'
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

type Reader = { pos: number; uint32(): number; skipType(type: number): void }
type Op = {
  opType: string
  input: string[]
  output: string[]
  attribute?: { name: string; type: number; i: number }[]
  docString?: string
}

// 与整个张量同时求值等价。按头拆分 Q/K/V，只需一头的注意力矩阵，
// Softmax 仍然跨完整时间轴。按原顺序拼回，权重、输入和输出保持原样。
function attention(qk: Op, softmax: Op, av: Op, index: number) {
  if (
    qk.opType !== 'MatMul' ||
    av.opType !== 'MatMul' ||
    softmax.input[0] !== qk.output[0] ||
    av.input[0] !== softmax.output[0]
  )
    throw new Error('分轨模型的注意力结构不符。')
  const node = (
    opType: string,
    input: string[],
    output: string[],
    args: Record<string, number> = {},
  ): Op => ({
    opType,
    input,
    output,
    attribute: Object.entries(args).map(([name, i]) => ({ name, type: 2, i })),
  })
  const heads = Array.from({ length: 8 }, (_, i) => 'n' + index + 'h' + i)
  const split = (name: string, part: string) =>
    node(
      'Split',
      [name],
      heads.map((h) => h + part),
      { axis: 1, num_outputs: heads.length },
    )
  return [
    split(qk.input[0]!, 'q'),
    split(qk.input[1]!, 'k'),
    split(av.input[1]!, 'v'),
    ...heads.flatMap((h) => [
      node('MatMul', [h + 'q', h + 'k'], [h + 'a']),
      node('Softmax', [h + 'a'], [h + 'b'], { axis: -1 }),
      node('MatMul', [h + 'b', h + 'v'], [h + 'c']),
    ]),
    node(
      'Concat',
      heads.map((h) => h + 'c'),
      av.output,
      { axis: 1 },
    ),
  ]
}

export function projectHeads(bytes: Buffer) {
  const hash = digest(bytes)
  if (hash === optimized) return bytes
  if (hash !== source) throw new Error('分轨模型首片不匹配，请重新运行 pnpm prepare:voice。')
  // 只在构建机使用已锁定的 ONNX Runtime 随附的 protobuf 读写器。
  // 逐个读取 graph.node，不反序列化后面 180 MB 的权重。
  const local = createRequire(import.meta.url)
  const ort = createRequire(local.resolve('onnxruntime-web'))
  const reader: Reader = ort('protobufjs/minimal').Reader.create(bytes)
  const {
    NodeProto,
    GraphProto,
  }: {
    NodeProto: { decodeDelimited(reader: Reader): Op }
    GraphProto: { encode(graph: { node: Op[] }): { finish(): Uint8Array } }
  } = ort('../lib/onnxjs/ort-schema/protobuf/onnx.js').onnx
  // ModelProto.graph 为第 7 字段，GraphProto.node 为第 1 字段。
  for (let tag = reader.uint32(); tag !== 58; tag = reader.uint32()) reader.skipType(tag & 7)
  reader.uint32()
  const changes: { at: number; data: Uint8Array }[] = []
  let prev: Op | undefined,
    at = 0
  for (let i = 0; bytes[reader.pos] === 10; i++) {
    const start = reader.pos
    reader.uint32()
    const op = NodeProto.decodeDelimited(reader)
    if (prev && op.opType === 'Softmax' && reader.uint32() === 10) {
      const node = attention(prev, op, NodeProto.decodeDelimited(reader), i - 1)
      const encode = () => GraphProto.encode({ node }).finish()
      // 原节点附有很长的训练调试信息。用 ONNX 允许的文档字段补齐长度，
      // 固定其余节点、所有权重及后十个缓存分片的位置。
      const size = reader.pos - at
      const last = node.at(-1)!
      last.docString = ' '.repeat(1024)
      last.docString = ' '.repeat(1024 + size - encode().length)
      const data = encode()
      if (data.length !== size) throw new Error('分轨运算图长度不符。')
      changes.push({ at, data })
      i++
    }
    prev = op
    at = start
  }
  const result = Buffer.from(bytes)
  for (const { at, data } of changes) result.set(data, at)
  if (changes.length !== 10 || digest(result) !== optimized)
    throw new Error('分轨运算图校验未通过。')
  return result
}

// 只改公开构建的副本，保留下载的原版分片。没有准备模型的源码环境仍可构建和使用独奏。
export function voiceModel(): Plugin {
  return {
    name: 'voice-model',
    configureServer(server) {
      server.middlewares.use('/' + filename, (req, res, next) => {
        const path = join(server.config.publicDir, filename)
        if (req.method !== 'GET' || !existsSync(path)) return next()
        const data = projectHeads(readFileSync(path))
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', data.length)
        res.end(data)
      })
    },
    writeBundle({ dir }) {
      if (!dir) return
      const path = join(dir, filename)
      if (existsSync(path)) writeFileSync(path, projectHeads(readFileSync(path)))
    },
  }
}
