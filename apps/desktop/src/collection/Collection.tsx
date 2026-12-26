import { saveChoice } from '../piano/recommendation'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { buildSong, prepare, type Definition } from '../importer/definition'
import { checkedAlignment, parseLines } from '../lyrics/timeline'
import { commit, listSaved, storageError } from './cache'
import { rememberVocal } from '../transcribe/restore'
import {
  Collection,
  canRemove,
  defaults,
  restoreEntries,
  unavailable,
  type Entry,
  type ImportDetails,
} from './context'

const builtIn = defaults.filter((row) => !canRemove(row))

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
      const state = restoreEntries(defaults, records)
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

  async function write(row: Entry, remove = false, details?: ImportDetails) {
    if (!ready) return unavailable()
    const { song, ...saved } = row
    const change = { ...saved, revision: saved.revision + 1 }
    try {
      await commit(change, details?.audio, remove, details?.backing, details?.reanalyze)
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
  async function add(data: Definition, raw: string, details: ImportDetails) {
    const name = prepare(
      data,
      raw,
      rows.map((row) => row.song.title),
    )
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    const song = buildSong(data, id)
    const aligned = checkedAlignment(song, raw, details.aligned)
    await write(
      { song, data, raw, aligned, id, name, revision: 0, fileKey: details.fileKey },
      false,
      details,
    )
    return song
  }
  async function remove(row: Entry) {
    if (!canRemove(row)) throw new Error('内置示范曲不可删除。')
    await write(row, true)
    if (row.data) {
      saveChoice(row.id + '.solo')
      saveChoice(row.id + '.vocal')
    } else {
      try {
        localStorage.removeItem(row.id)
      } catch {
        // 旧版歌词存储不可用时，IndexedDB 的删除标记仍然有效。
      }
    }
  }
  async function rename(row: Entry, title: string) {
    if (!row.data || row.song.format !== '音频') throw new Error('这首曲子无法更名。')
    const data = { ...row.data, title }
    const name = prepare(
      data,
      row.raw,
      rows.filter((item) => item.id !== row.id).map((item) => item.song.title),
    )
    // 沿用同一条记录和版本检查，不重写音频、分轨、歌词对齐或手工谱。
    const song = { ...row.song, title }
    rememberVocal(song, data)
    await write({ ...row, data, song, name })
    return song
  }
  async function saveWords(row: Entry, raw: string, timed?: string) {
    if (raw) parseLines(raw, row.song)
    await write({ ...row, raw, aligned: checkedAlignment(row.song, raw, timed) })
  }
  const value = {
    ready,
    issue,
    reload,
    add,
    rename,
    saveWords,
    remove,
    // 首次读取完成前，避免已删除的本地谱短暂出现在选曲列表里。
    entries: !ready && !issue ? builtIn : rows,
  }
  return <Collection.Provider value={value}>{children}</Collection.Provider>
}
