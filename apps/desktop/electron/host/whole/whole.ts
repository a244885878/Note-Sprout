import { utilityProcess } from 'electron'
import { join } from 'node:path'
import { activityFrames, blockFrames, type Scan } from '../meter'
import { isWholeRequest, validBlock, type Chunk, type Scans, type Side } from './wholeRequest'
import { previewFields } from '../preview/previewRequest'

function worker() {
  const child = utilityProcess.fork(join(__dirname, 'wholeWorker.js'), [], {
    serviceName: '音芽整曲对照',
    stdio: 'ignore',
  })
  let waiting: ((data: unknown) => void) | undefined
  let stopped = false,
    ready = false
  let request: Side | number | undefined
  function post() {
    if (!ready || stopped || request === undefined) return
    try {
      child.postMessage(request)
      request = undefined
    } catch {
      close()
    }
  }
  function close() {
    if (!stopped) {
      stopped = true
      request = undefined
      waiting?.(null)
      if (child.pid) child.kill()
    }
  }
  child.once('spawn', () => {
    ready = true
    if (stopped) child.kill()
    else post()
  })
  child.on('message', (data) => waiting?.(data))
  child.once('error', close)
  child.once('exit', () => {
    stopped = true
    waiting?.(null)
  })
  function ask(data: Side | number): Promise<unknown> {
    if (stopped || waiting) return Promise.resolve(null)
    return new Promise((resolve) => {
      const timeout = setTimeout(close, 20000)
      waiting = (data) => {
        clearTimeout(timeout)
        waiting = undefined
        resolve(data)
      }
      request = data
      post()
    })
  }
  return { ask, close }
}
type Job = { id: number; frames: number; engines: ReturnType<typeof worker>[]; busy: boolean }
let active: Job | undefined
function end(job: Job) {
  if (active === job) active = undefined
  for (const engine of job.engines) engine.close()
}
export function cancelWhole(id?: number) {
  if (active && (id === undefined || id === active.id)) end(active)
}
function validScan(data: unknown, frames: number): data is Scan {
  const meter = data as Scan
  return (
    !!meter &&
    Number.isFinite(meter.level) &&
    Number.isFinite(meter.peak) &&
    meter.peak > 0 &&
    meter.peak <= 1 &&
    meter.activity instanceof Uint8Array &&
    meter.activity.length === Math.ceil(frames / activityFrames)
  )
}
export async function startWhole(input: unknown): Promise<Scans | null> {
  if (!isWholeRequest(input)) return null
  cancelWhole()
  const { id, frames } = input
  const job: Job = { id, frames, busy: true, engines: [] }
  active = job
  try {
    job.engines.push(worker())
    job.engines.push(worker())
    const [reference, candidate] = await Promise.all(
      job.engines.map((e, i) =>
        e.ask({ frames, notes: (i ? input.candidate : input.reference).map(previewFields) }),
      ),
    )
    if (active === job && validScan(reference, frames) && validScan(candidate, frames)) {
      job.busy = false
      return { reference, candidate }
    }
  } catch {
    /* 由调用方显示重试入口 */
  }
  end(job)
  return null
}
export async function readWhole(id: number, index: number): Promise<Chunk | null> {
  const job = active
  if (!job || job.busy || id !== job.id || !validBlock(index, job.frames)) return null
  job.busy = true
  const [reference, candidate] = await Promise.all(job.engines.map((e) => e.ask(index)))
  job.busy = false
  const count = 2 * Math.min(blockFrames, job.frames - index * blockFrames)
  if (
    active === job &&
    reference instanceof Float32Array &&
    candidate instanceof Float32Array &&
    reference.length === count &&
    candidate.length === count
  )
    return { reference, candidate }
  end(job)
  return null
}
