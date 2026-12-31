import type { Definition } from './definition'

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('')

// 只保存文件内容摘要。文件名、修改时间、用户改过的曲名和歌词都不参与。
export async function fileKey(file: Blob, signal: AbortSignal) {
  if (!crypto.subtle) return
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  signal.throwIfAborted()
  return hex(new Uint8Array(hash))
}

// 局域网 HTTP 页面也要能按原始字节判重。仅曲库使用这个后备实现，
// 不改变跨文件交换必须使用安全上下文的限制。
export async function importKey(file: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  const key = await fileKey(file, signal)
  if (key) return key
  const { sha256 } = await import('@noble/hashes/sha2.js')
  const hash = sha256.create()
  const chunk = 1024 * 1024
  for (let i = 0; i < file.size; i += chunk) {
    signal.throwIfAborted()
    const bytes = await file.slice(i, i + chunk).arrayBuffer()
    signal.throwIfAborted()
    hash.update(new Uint8Array(bytes))
  }
  return hex(hash.digest())
}

// 有意另存增强谱时，仍然不能重复保存相同结果。旧版条目可能没有原文件摘要。
export function enhancedKey(data?: Definition) {
  if (data?.format !== 'JSON' || !data.backing || data.sheet.nativeVersion !== 1) return
  const key = data.sheet.nativeKey
  if (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)) return key
}

type ImportIdentity = { fileKey?: string; sourceKey?: string; data?: Definition; deleted?: true }

export function matchesFile(row: ImportIdentity, key: string) {
  return !row.deleted && (row.fileKey === key || row.sourceKey === key)
}

// 表单和最终写事务必须使用同一标准。配对导入时摘要覆盖谱和伴奏，
// 谱内自带的复核标识不能把不同的文件误判为同一份。
export function duplicateOf<T extends ImportIdentity>(
  rows: T[],
  incoming: ImportIdentity,
  reanalyze = false,
) {
  const { fileKey, sourceKey } = incoming
  if (fileKey && !reanalyze)
    return rows.find(
      (row) => matchesFile(row, fileKey) || (sourceKey && matchesFile(row, sourceKey)),
    )
  const key = enhancedKey(incoming.data)
  if (key) return rows.find((row) => !row.deleted && enhancedKey(row.data) === key)
}
