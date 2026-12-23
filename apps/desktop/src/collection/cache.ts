import type { Definition } from '../importer/definition'

// 曲谱与歌词在同一条记录内。音频另存，打开曲库不读取大文件。
export type Saved = {
  id: string
  name?: string
  data?: Definition
  raw: string
  aligned?: string
  revision: number
  deleted?: true
}
function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('notesprout.collection', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('scores', { keyPath: 'id' }).createIndex('name', 'name', {
        unique: true,
      })
      db.createObjectStore('audio')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('请关闭其他音芽标签页后重试。'))
  })
}
async function retrieve<T>(table: string, key?: string) {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const store = db.transaction(table).objectStore(table)
      const query = key === undefined ? store.getAll() : store.get(key)
      query.onsuccess = () => resolve(query.result as T)
      query.onerror = () => reject(query.error)
    })
  } finally {
    db.close()
  }
}
export const listSaved = () => retrieve<Saved[]>('scores')
type AudioData = { bytes: ArrayBuffer; type: string }
export async function originalFile(id: string) {
  const stored = await retrieve<AudioData | undefined>('audio', id)
  return stored && new Blob([stored.bytes], { type: stored.type })
}

export async function commit(change: Saved, file?: File, remove = false, backing?: Blob) {
  // 在事务开始前读取字节，避免浏览器依赖原文件句柄或提前结束事务。
  const stem = backing && { bytes: await backing.arrayBuffer(), type: backing.type }
  const clip = file
    ? { bytes: await file.arrayBuffer(), type: file.type.startsWith('audio/') ? file.type : '' }
    : undefined
  const db = await open()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['scores', 'audio'], 'readwrite')
      const scores = tx.objectStore('scores')
      const audio = tx.objectStore('audio')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('曲库已更新，请刷新后重试。'))
      const previous = scores.get(change.id)
      previous.onsuccess = () => {
        const prior = previous.result as Saved | undefined
        if (prior?.deleted || (prior?.revision ?? 0) !== change.revision - 1) {
          tx.abort()
          return
        }
        try {
          if (remove) {
            if (change.data) {
              scores.delete(change.id)
            } else {
              // 本地谱会随页面再次载入。只保留删除标记，不占用曲名或保留歌词。
              scores.put({
                id: change.id,
                revision: change.revision,
                deleted: true,
                raw: '',
              } satisfies Saved)
            }
            audio.delete(change.id)
            audio.delete('backing:' + change.id)
          } else {
            scores.put(change)
            if (stem) audio.put(stem, 'backing:' + change.id)
            if (clip) audio.put(clip, change.id)
          }
        } catch {
          tx.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}
export function storageError(error: unknown) {
  if (error instanceof DOMException && error.name === 'ConstraintError')
    return '曲名已存在，请换一个名字。'
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return '浏览器空间不足，请清理不用的曲目或选择较小的文件。'
  if (
    error instanceof Error &&
    !(error instanceof DOMException) &&
    error.message.startsWith('曲库已更新')
  )
    return error.message
  return '无法写入本机曲库，请检查浏览器存储权限和可用空间后重试。'
}
