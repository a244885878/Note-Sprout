import type { Song } from '../../../../src/library/catalog/catalog'
import type { Studio } from '../../../host/bridge'
import { rate, type Scan } from '../../../host/meter'
import { interpret, phraseSummary, type Shape } from '../../playback/performance'
import { ClipError } from '../listening/levels'
import { plan } from '../listening/plan'

let nextId = 0
function bandPeak(samples?: DataView) {
  if (!samples) return 0
  let peak = 0
  for (let i = 0; i < samples.byteLength; i += 2)
    peak = Math.max(peak, Math.abs(samples.getInt16(i, true)))
  return (0.65 * peak) / 32768
}

// 整曲只测一次响度。按最坏同相叠加预留统一余量，切段时绝不单独改变电平。
export function wholeLevels(a: Scan, b: Scan, backing = 0) {
  const trimDb = a.level - b.level
  if (!Number.isFinite(trimDb) || Math.abs(trimDb) > 36)
    throw new ClipError('整曲响度不完整，请换一首曲子。')
  const trim = 10 ** (trimDb / 20)
  const peak = Math.max(a.peak, trim * b.peak) + backing
  const gain = Math.min(1, 0.94 / peak)
  return { trimDb, trim, gain }
}

export type WholeClip = Awaited<ReturnType<typeof prepareWhole>>
export async function prepareWhole(
  api: Studio,
  song: Song,
  shape: Shape,
  samples: DataView | undefined,
  signal: AbortSignal,
) {
  const last = song.solo.demo?.at(-1)
  if (!last) throw new ClipError('请选择有逐音示范的曲谱。')
  const duration = Math.max((samples?.byteLength ?? 0) / 88200, last.start + last.seconds + 0.75)
  const { frames, events, indexes } = plan(song, 0, duration)
  const candidate = interpret(shape, events, indexes)
  if (
    !candidate.some(
      (n, i) => n.velocity !== events[i]!.velocity || n.duration !== events[i]!.duration || n.tail,
    )
  )
    throw new ClipError('整曲没有可对照的变化，请试试其他项目。')
  const id = ++nextId
  const cancel = () => api.cancelWhole(id)
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const scans = await api.startWhole({ id, frames, reference: events, candidate })
    signal.throwIfAborted()
    if (!scans) throw new ClipError('未能准备整曲，请重试或切回片段。')
    const values = wholeLevels(scans.reference, scans.candidate, bandPeak(samples))
    let pending = Promise.resolve()
    const whole = {
      frames,
      read(index: number) {
        const task = pending.then(() => (signal.aborted ? null : api.readWhole(id, index)))
        pending = task.then(
          () => {},
          () => {},
        )
        return task
      },
    }
    return {
      whole,
      shape,
      piano: shape.mode,
      reference: scans.reference.activity,
      candidate: scans.candidate.activity,
      band: samples,
      values,
      coverage: undefined,
      start: 0,
      duration: frames / rate,
      detail: phraseSummary(shape, indexes).replace('本段', '整曲'),
    }
  } catch (e) {
    signal.removeEventListener('abort', cancel)
    cancel()
    throw e
  }
}
