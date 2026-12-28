import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rmdir, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { encode } from './codec'
import { rate, type Mark, type Source, type Reason } from './model'
import type { CaptureBlock } from '../audio'

export const logFile = 'events.jsonl'
export const dataFile = 'audio.f32'
export const validId = (id: string) =>
  typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)

export async function folder(root: string, id: string) {
  if (!validId(id)) throw Error('无效作品')
  const dir = join(root, id)
  if (!(await lstat(root)).isDirectory() || !(await lstat(dir)).isDirectory())
    throw Error('作品目录无效')
  return dir
}

export async function erase(root: string, id: string) {
  const dir = await folder(root, id)
  // 不递归删除，不跟随链接，只处理这个作品的已知文件。
  for (const file of [dataFile, logFile]) {
    try {
      await unlink(join(dir, file))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
  await rmdir(dir)
}
export type Entry = {
  start: number
  frames: number
  lead: number
  band: number
  crc: number
  origin: number
  actions: number[]
  marks: Mark[]
}
const line = (value: object) => JSON.stringify(value) + '\n'
export async function createWriter(root: string, input: Source) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory()) throw Error('作品目录无效')
  const id = randomUUID()
  const dir = join(root, id)
  await mkdir(dir, { mode: 0o700 })
  let log: FileHandle | undefined, audio: FileHandle | undefined
  try {
    log = await open(join(dir, logFile), 'wx', 0o600)
    audio = await open(join(dir, dataFile), 'wx', 0o600)
    await log.writeFile(line({ version: 1, date: Date.now(), rate, source: input }))
    return new Writer(id, log, audio)
  } catch (e) {
    await Promise.allSettled([log?.close(), audio?.close()])
    await erase(root, id).catch(() => {})
    throw e
  }
}

class Writer {
  frames = 0
  private lastSync = 0
  constructor(
    readonly id: string,
    private log: FileHandle,
    private audio: FileHandle,
  ) {}
  // 串行追加。先写音频，再提交对应记录。恢复到最后一行且数据完整的片段。
  async append(block: CaptureBlock, marks: Mark[]) {
    if (!block.samples.length && !block.events.length && !marks.length) return
    const { lead, band, packed } = encode(block.samples)
    const entry: Entry = {
      start: this.frames,
      frames: block.samples.length / 4,
      origin: block.origin,
      lead,
      band,
      crc: crc32(packed),
      actions: Array.from(block.events),
      marks,
    }
    if (packed.length) await this.audio.writeFile(packed)
    await this.log.writeFile(line(entry))
    this.frames += entry.frames
    if (this.frames - this.lastSync >= 2 * rate) {
      await this.audio.datasync()
      await this.log.datasync()
      this.lastSync = this.frames
    }
  }
  async finish(reason: Reason) {
    try {
      await this.audio.datasync()
      await this.log.writeFile(line({ end: this.frames, reason }))
      await this.log.datasync()
    } finally {
      await Promise.allSettled([this.log.close(), this.audio.close()])
    }
  }
}
export type TakeWriter = Awaited<ReturnType<typeof createWriter>>
