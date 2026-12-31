import { statfs } from 'node:fs/promises'
import type { openAudio } from '../../audio'
import { Archive } from '../archive/archive'
import {
  snapshot,
  source,
  type Snapshot,
  type Source,
  type Outcome,
  type Mark,
  type MediaBlock,
  type Reason,
} from '../model'
import { createWriter, type TakeWriter } from '../archive/writer'

type Audio = Pick<
  ReturnType<typeof openAudio>,
  'poll' | 'beginCapture' | 'pullCapture' | 'endCapture'
>
type Session = {
  writer: TakeWriter
  reason?: Reason
  stopped?: number
  marks: Mark[]
  media: MediaBlock[]
  voice: boolean
  missingMedia?: boolean
  end?: Promise<Outcome>
  wake?: () => void
}

// 磁盘操作串行等待，不阻塞音频线程。只向页面返回作品编号和可展示的状态。
export class Recorder {
  readonly archive: Archive
  private active?: Session
  private opening?: Promise<boolean>
  private drain = false
  constructor(
    readonly root: string,
    private audio: Audio,
    private complete: (info: Outcome) => void,
  ) {
    this.archive = new Archive(root)
  }
  get busy() {
    return !!(this.active || this.opening)
  }
  get current() {
    return this.active?.writer.id
  }
  start(value: Source) {
    const input = source(value)
    if (!input || this.busy) return Promise.resolve(false)
    this.opening = this.arm(input)
      .catch(() => false)
      .finally(() => {
        this.opening = undefined
      })
    return this.opening
  }
  private async arm(input: Source) {
    if (this.drain) {
      const { state } = this.audio.pullCapture()
      if (state === 1 || state === 2) return false
      this.drain = false
    }
    const writer = await createWriter(this.root, input)
    let ready = false
    try {
      const space = await statfs(this.root)
      if (space.bavail * space.bsize >= 32 * 1024 * 1024) ready = this.audio.beginCapture()
    } finally {
      if (!ready) {
        await writer.finish('storage').catch(() => {})
        await this.archive.remove(writer.id).catch(() => {})
      }
    }
    if (!ready) return false
    const active: Session = { writer, marks: [], media: [], voice: !!input.voiceRate }
    this.active = active
    active.end = this.run(active)
    return true
  }
  receive(input: MediaBlock | null) {
    const live = this.active
    if (!live || live.reason) return
    if (input?.voice && !live.voice) return
    const data = input?.samples
    if (
      !input ||
      !(data instanceof Float32Array) ||
      !data.length ||
      data.length > 4096 ||
      data.length % 2 ||
      !Number.isSafeInteger(input.at) ||
      Math.abs(input.at - this.audio.poll().frames) > 240000 ||
      live.media.length >= 160 ||
      !data.every((x) => Number.isFinite(x) && Math.abs(x) < 64)
    ) {
      live.missingMedia = true
      return
    }
    live.media.push({ at: input.at, samples: data, voice: input.voice === true })
  }
  mark(value: Snapshot) {
    const live = this.active
    if (!live || live.reason || live.marks.length >= 1024) return
    const settings = snapshot(value)
    if (settings) live.marks.push({ frame: this.audio.poll().frames, settings })
  }
  async stop(reason: Reason = 'saved'): Promise<Outcome | null> {
    if (this.opening) await this.opening
    const live = this.active
    if (!live) return null
    if (!live.reason) {
      live.reason = reason
      live.stopped = performance.now()
      this.audio.endCapture()
      live.wake?.()
    }
    return live.end ?? null
  }
  private async run(live: Session): Promise<Outcome> {
    const writer = live.writer
    let last = performance.now()
    let reason: Reason = 'interrupted'
    let failed = false
    try {
      for (;;) {
        const block = this.audio.pullCapture()
        const now = performance.now()
        if (block.samples.length) last = now
        if (!failed && block.state >= 2) {
          const marks = live.marks
            .splice(0)
            .map((m) => ({ ...m, frame: Math.max(0, m.frame - block.origin) }))
          try {
            const media = live.media.splice(0)
            await writer.append(block, marks)
            for (const packet of media) await writer.appendMedia(block.origin, packet)
          } catch {
            failed = true
            if (!live.reason) void this.stop('storage')
          }
        }
        if (block.state === 0 || block.state >= 3) {
          reason = block.state === 4 ? 'overflow' : (live.reason ?? 'interrupted')
          break
        }
        if (now - last > 2500 || (live.stopped && now - live.stopped > 1500)) {
          this.audio.endCapture()
          this.drain = true
          break
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, live.reason ? 10 : 250)
          live.wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
        live.wake = undefined
      }
    } catch {
      this.drain = true
      try {
        this.audio.endCapture()
      } catch {
        /* 设备已关闭 */
      }
    }
    if (failed) reason = 'storage'
    try {
      await writer.finish(reason, live.missingMedia)
    } catch {
      reason = 'storage'
    }
    const { id, frames } = writer
    if (!frames) await this.archive.remove(id).catch(() => {})
    const result = { id: frames ? id : undefined, reason, frames }
    this.active = undefined
    this.complete(result)
    return result
  }
}
