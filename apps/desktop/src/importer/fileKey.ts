import type { Definition } from './definition'

// 只保存文件内容摘要。文件名、修改时间、用户改过的曲名和歌词都不参与。
export async function fileKey(file: Blob, signal: AbortSignal) {
  if (!crypto.subtle) return
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  signal.throwIfAborted()
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
}

// 有意另存增强谱时，仍然不能重复保存相同结果。旧版条目可能没有原文件摘要。
export function enhancedKey(data?: Definition) {
  if (data?.format !== 'JSON' || !data.backing || data.sheet.nativeVersion !== 1) return
  const key = data.sheet.nativeKey
  if (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)) return key
}
