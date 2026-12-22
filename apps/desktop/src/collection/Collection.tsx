import { saveChoice } from '../piano/recommendation'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { buildSong, prepare, legacyLyrics, type Definition } from '../importer/definition'
import { parseLines } from '../lyrics/timeline'
import { commit, listSaved, storageError, type Saved } from './cache'
import { Collection, defaults, unavailable, type Entry } from './context'
function hydrate(records: Saved[]) {
  const songs: Entry[] = []
  let invalid = 0
  for (const record of records) {
    if (!record.data) continue
    try {
      const song = buildSong(record.data, record.id)
      if (record.raw) parseLines(record.raw, song)
      songs.push({ ...record, song })
    } catch {
      invalid++
    }
  }
  const byId = new Map(records.map((item) => [item.id, item]))
  const fixed = defaults.map((row) => {
    const stored = byId.get(row.id)
    if (!stored) return { ...row, raw: legacyLyrics(row.song) }
    try {
      if (stored.raw) parseLines(stored.raw, row.song)
      return { ...row, raw: stored.raw, revision: stored.revision }
    } catch {
      invalid++
      return { ...row, revision: stored.revision }
    }
  })
  return { rows: [...fixed, ...songs], invalid }
}

export default function CollectionProvider({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState(defaults)
  const [ready, setReady] = useState(false)
  const [issue, setIssue] = useState('')
  const generation = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)
  async function reload() {
    const attempt = ++generation.current
    try {
      const records = await listSaved()
      if (attempt !== generation.current) return
      const state = hydrate(records)
      setRows(state.rows)
      setReady(true)
      setIssue(state.invalid ? '有本地曲谱格式异常，已跳过，原数据仍保留。' : '')
    } catch {
      if (attempt !== generation.current) return
      setReady(false)
      setIssue('暂时无法读取本机曲库，请检查浏览器存储权限。')
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(reload, 0)
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('notesprout.library')
      channel.current.onmessage = reload
    }
    return () => {
      clearTimeout(timer)
      channel.current?.close()
      channel.current = null
    }
  }, [])

  async function write(row: Entry, remove = false, audio?: File, backing?: Blob) {
    if (!ready) return unavailable()
    const { song, ...saved } = row
    const change = { ...saved, revision: saved.revision + 1 }
    try {
      await commit(change, audio, remove, backing)
    } catch (error) {
      throw new Error(storageError(error), { cause: error })
    }
    generation.current++
    setRows((old) => {
      if (remove) return old.filter((entry) => entry.id !== row.id)
      const entry = { ...change, song }
      return old.some((item) => item.id === row.id)
        ? old.map((item) => (item.id === row.id ? entry : item))
        : [...old, entry]
    })
    channel.current?.postMessage('changed')
  }
  async function add(data: Definition, raw: string, audio?: File, backing?: Blob) {
    const name = prepare(
      data,
      raw,
      rows.map((row) => row.song.title),
    )
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    const song = buildSong(data, id)
    await write({ song, data, raw, id, name, revision: 0 }, false, audio, backing)
    return song
  }
  async function remove(row: Entry) {
    if (!row.data) throw new Error('只能删除从网页导入的曲目。')
    await write(row, true)
    saveChoice(row.id + '.solo')
    saveChoice(row.id + '.vocal')
  }
  async function saveWords(row: Entry, raw: string) {
    if (raw) parseLines(raw, row.song)
    await write({ ...row, raw })
  }
  const value = {
    ready,
    issue,
    reload,
    add,
    saveWords,
    remove,
    entries: rows,
  }
  return <Collection.Provider value={value}>{children}</Collection.Provider>
}
