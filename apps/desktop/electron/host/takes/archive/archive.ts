import { lstat, open, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { readMix, writeMix } from '../mix/mix'
import { validateTiming, voiceWindow } from '../mix/alignment'
import { decode } from './codec'
import {
  blockFrames,
  rate,
  snapshot,
  source,
  type Work,
  type TrackBlock,
  type Alignment,
  type Mix,
} from '../model'
import { dataFile, erase, folder, logFile, validId, type Entry } from './writer'

type Part = Pick<Entry, 'start' | 'frames' | 'lead' | 'band' | 'crc'> & {
  offset: number
  media?: boolean
  voice?: boolean
}
type Window = { from: number; until: number }
type Index = { work: Work; parts: Part[]; native: Window[] }
const channel = (n: number) => n === 0 || n === 1 || n === 2
const stops = ['saved', 'interrupted', 'overflow', 'storage']

async function scan(root: string, id: string): Promise<Index> {
  const dir = await folder(root, id)
  const path = join(dir, logFile)
  const [ledger, data] = await Promise.all([lstat(path), lstat(join(dir, dataFile))])
  if (!ledger.isFile() || !data.isFile() || ledger.size > 32 * 1024 * 1024)
    throw Error('作品索引无效')
  const lines = (await readFile(path, 'utf8')).split('\n')
  // 末行未换行说明提交中断。
  lines.pop()
  const header = JSON.parse(lines.shift() ?? '')
  const input = source(header?.source)
  if (header?.version !== 1 || header.rate !== rate || !input || !Number.isFinite(header.date))
    throw Error('作品头无效')
  const work: Work = {
    id,
    name: input.name,
    date: header.date,
    frames: 0,
    bytes: ledger.size + data.size,
    keys: 0,
    pedals: 0,
    pauses: 0,
    speeds: 0,
    lead: false,
    band: false,
    reason: 'recovered',
    voiceRate: input.voiceRate,
  }
  const parts: Part[] = []
  const extra: Part[] = []
  const native: Window[] = []
  let offset = 0,
    last = input.settings
  for (const line of lines) {
    try {
      const row = JSON.parse(line)
      if ('end' in row) {
        if (row.end === work.frames && offset === data.size && stops.includes(row.reason))
          work.reason = row.reason
        if (row.missingMedia === true) work.missingMedia = true
        break
      }
      if (row.layer === 'media' || (row.layer === 'voice' && input.voiceRate)) {
        const { start, frames, channels, crc } = row
        if (
          !Number.isSafeInteger(start) ||
          start < 0 ||
          start > work.frames + 5 * rate ||
          !Number.isSafeInteger(frames) ||
          frames < 1 ||
          frames > 2048 ||
          (channels !== 1 && channels !== 2) ||
          !Number.isInteger(crc)
        )
          break
        const length = frames * channels * 4
        if (offset + length > data.size) break
        extra.push({
          start,
          frames,
          offset,
          crc,
          lead: 0,
          band: channels,
          media: true,
          voice: row.layer === 'voice',
        })
        offset += length
        continue
      }
      const { start, frames, lead, band, crc, actions, marks } = row as Entry
      if (
        start !== work.frames ||
        !Number.isSafeInteger(frames) ||
        frames < 0 ||
        frames > 262144 ||
        !channel(lead) ||
        !channel(band) ||
        !Number.isInteger(crc) ||
        !Array.isArray(actions) ||
        actions.length % 12 ||
        !Array.isArray(marks)
      )
        break
      const bytes = frames * (lead + band) * 4
      if (offset + bytes > data.size) break
      if (frames) parts.push({ start, frames, lead, band, crc, offset })
      offset += bytes
      work.frames += frames
      if (lead) work.lead = true
      if (band) work.band = true
      for (let i = 0; i < actions.length; i += 12) {
        // 5 启动或定位标准伴奏，6 停止伴奏，7 全部清音。与原生 NS_BACKING 等同。
        // 在录音回读时按实际生效帧划定区间，不让另一时钟中迟到的余音重复叠入。
        const op = actions[i + 1]
        const frame = actions[i]!
        if ((op === 5 || op === 6 || op === 7) && Number.isSafeInteger(frame)) {
          const last = native.at(-1)
          if (last) last.until = Math.min(last.until, frame)
          if (op === 5) {
            const next = Math.round(actions[i + 6]! * rate) - row.origin
            const until = next + Math.round(actions[i + 7]! * rate)
            if (Number.isSafeInteger(next) && Number.isSafeInteger(until) && until > frame)
              native.push({ from: Math.max(next, frame), until })
          }
        }
        if (actions[i + 1] === 0 && actions[i + 5] === 1) work.keys++
        if (actions[i + 1] === 3 && actions[i + 5] === 1) work.pedals++
      }
      for (const mark of marks) {
        const next = snapshot(mark?.settings)
        if (!next) continue
        if (next.paused && !last.paused) work.pauses++
        if (last.speed !== next.speed) work.speeds++
        last = next
      }
    } catch {
      break
    }
  }
  for (const p of extra)
    if (p.start < work.frames) {
      if (p.voice) work.voice = true
      else work.band = true
      parts.push(p)
    }
  await readMix(dir, work)
  if (work.voice && input.voiceOffsetMs !== undefined && !work.mix && !work.invalidMix)
    work.mix = { levels: [100, 100, 100], alignment: { offsetMs: input.voiceOffsetMs, driftMs: 0 } }
  return { work, parts, native }
}

export class Archive {
  private cache?: Index
  private editing = new Set<string>()
  constructor(readonly root: string) {}
  async list(exclude?: string) {
    let dirs
    try {
      dirs = await readdir(this.root, { withFileTypes: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw e
    }
    const works: Work[] = []
    for (const d of dirs) {
      const id = d.name
      if (!validId(id) || id === exclude || !d.isDirectory()) continue
      try {
        works.push((await scan(this.root, id)).work)
      } catch {
        works.push({
          id,
          name: '无法读取的录音',
          date: 0,
          frames: 0,
          bytes: 0,
          keys: 0,
          pedals: 0,
          pauses: 0,
          speeds: 0,
          lead: false,
          band: false,
          reason: 'damaged',
        })
      }
    }
    return works.sort((a, b) => b.date - a.date)
  }
  async remove(id: string) {
    if (this.editing.has(id)) throw Error('作品正在保存')
    this.editing.add(id)
    try {
      if (this.cache?.work.id === id) this.cache = undefined
      await erase(this.root, id)
    } finally {
      this.editing.delete(id)
    }
  }
  async saveMix(value: Mix) {
    if (!validId(value?.id) || this.editing.has(value.id)) throw Error('无效作品或作品正在编辑')
    this.editing.add(value.id)
    try {
      const work = await this.describe(value.id)
      await writeMix(await folder(this.root, value.id), work, value)
      if (this.cache?.work.id === value.id) this.cache = undefined
    } finally {
      this.editing.delete(value.id)
    }
  }
  async describe(id: string) {
    if (!validId(id)) throw Error('无效作品')
    if (this.cache?.work.id !== id) this.cache = await scan(this.root, id)
    return this.cache.work
  }
  async read(id: string, index: number, alignment?: Alignment): Promise<TrackBlock> {
    if (!validId(id) || !Number.isSafeInteger(index) || index < 0) throw Error('无效片段')
    const { parts, work, native } =
      this.cache?.work.id === id ? this.cache : (this.cache = await scan(this.root, id))
    const start = index * blockFrames,
      end = Math.min(start + blockFrames, work.frames)
    if (end <= start) throw Error('片段超出范围')
    const timing = validateTiming(alignment, work.frames, !!work.voice)
    const adjusted =
      timing.offsetMs === 0 && timing.driftMs === 0
        ? undefined
        : voiceWindow(start, end, work.frames, timing)
    const dir = await folder(this.root, id)
    const path = join(dir, dataFile)
    if (!(await lstat(path)).isFile()) throw Error('音频文件无效')
    const file = await open(path, 'r')
    const primary = new Uint8Array(end - start)
    for (const window of native) {
      if (window.from >= end || window.until <= start) continue
      primary.fill(1, Math.max(0, window.from - start), Math.min(end, window.until) - start)
    }
    const out: TrackBlock = {
      lead: new Float32Array((end - start) * 2),
      band: new Float32Array((end - start) * 2),
      voice: work.voiceRate ? new Float32Array((end - start) * 2) : undefined,
    }
    try {
      for (const part of parts) {
        const shift = part.voice ? adjusted : undefined
        const from = shift?.from ?? start,
          until = shift?.until ?? end
        if (part.start >= until || until <= from) continue
        const next = part.start + part.frames
        const stride = part.lead + part.band
        if (next <= from || !stride) continue
        const packed = new Float32Array(stride * part.frames)
        const target = Buffer.from(packed.buffer)
        let at = 0
        while (at < target.byteLength) {
          const { bytesRead } = await file.read(
            target,
            at,
            target.byteLength - at,
            part.offset + at,
          )
          if (!bytesRead) throw Error('音频片段不完整')
          at += bytesRead
        }
        if (crc32(packed) !== part.crc) throw Error('录音校验失败')
        const begin = Math.max(from, part.start)
        const data = packed.subarray(
          (begin - part.start) * stride,
          (Math.min(until, next) - part.start) * stride,
        )
        if (part.media) {
          const track = part.voice ? (shift?.data ?? out.voice!) : out.band
          let j = (begin - from) * 2
          for (let i = 0; i < data.length; i += stride, j += 2) {
            if (!part.voice && primary[j / 2]) continue
            track[j] = data[i]!
            track[j + 1] = data[i + stride - 1]!
          }
        } else decode(data, part.lead, part.band, out, begin - start)
      }
      if (adjusted) adjusted.apply(out.voice!)
      return out
    } finally {
      await file.close()
    }
  }
}
