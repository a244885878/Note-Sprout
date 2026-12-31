import assert from 'node:assert/strict'
import { checkCalibration } from './calibration.mjs'
import { checkAlignment } from './alignment.mjs'
import { checkWave } from './wav.mjs'
import { checkPermission } from '../capture/permission.mjs'
import {
  mkdtemp,
  rm,
  readdir,
  readFile,
  appendFile,
  writeFile,
  truncate,
  symlink,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const system =
  process.platform === 'darwin' ? '音芽.app/Contents/Resources/app' : '音芽/resources/app'
const packaged = fileURLToPath(new URL('../../dist/' + system, import.meta.url))
const directory = process.argv[2] ? resolve(process.argv[2]) : packaged
const load = createRequire(join(directory, 'main.js'))
checkPermission(load)
const { Archive } = load('./takes/archive/archive.js')
const { createWriter, logFile, dataFile } = load('./takes/archive/writer.js')
const { Recorder } = load('./takes/capture/recorder.js')
const { rate, blockFrames } = load('./takes/model.js')
const settings = {
  mode: 'idle',
  tone: 'piano',
  speed: 1,
  pitch: 0,
  part: 'solo',
  position: 0,
  paused: false,
  waiting: false,
  guitar: false,
  backing: false,
}
const source = { name: '试录', revision: '1', settings }
const temp = await mkdtemp(join(tmpdir(), 'notesprout-archive-'))
const root = join(temp, 'Performances')
const archive = new Archive(root)
const make = (n, seed = 0) => {
  const samples = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const t = (i % 370) / 370
    if (seed % 3 === 1) samples[4 * i] = samples[4 * i + 1] = t
    if (seed % 3 === 2) {
      samples[4 * i] = t
      samples[4 * i + 1] = -t
    }
    if (Math.floor(seed / 3) === 1) samples[4 * i + 2] = samples[4 * i + 3] = 2 * t
    if (Math.floor(seed / 3) === 2) {
      samples[4 * i + 2] = t / 4
      samples[4 * i + 3] = t * 2
    }
  }
  return {
    origin: 701,
    state: 2,
    samples,
    events: new Float64Array([0, 0, 7, 1, 60, 1, 0, 60, 0, 85, 0, -1]),
  }
}
try {
  const writer = await createWriter(root, source)
  const n = 18833
  const blocks = Array.from({ length: 9 }, (_, i) => make(n, i))
  for (let i = 0; i < blocks.length; i++)
    await writer.append(
      blocks[i],
      i === 1 ? [{ frame: 76, settings: { ...settings, speed: 0.5, paused: true } }] : [],
    )
  await writer.finish('saved')
  const [work] = await archive.list()
  assert.equal(work.frames, n * blocks.length)
  assert.equal(work.keys, 9)
  assert.equal(work.pauses, 1)
  assert.equal(work.speeds, 1)
  assert.equal(work.reason, 'saved')
  const dir = join(root, work.id)
  const raw = await readFile(join(dir, dataFile))
  assert.equal(raw.byteLength, work.frames * 8)
  for (let index = 0; index < 2; index++) {
    const { lead, band } = await archive.read(work.id, index)
    for (let i = 0; i < lead.length / 2; i++) {
      const j = index * blockFrames + i
      const input = blocks[Math.floor(j / n)].samples
      for (let k = 0; k < 4; k++)
        assert.equal((k < 2 ? lead : band)[2 * i + (k % 2)], input[4 * (j % n) + k])
    }
  }
  for (const path of ['..', '../unknown', 123, null, work.id + '/..']) {
    await assert.rejects(archive.read(path, 0))
    await assert.rejects(archive.remove(path))
  }
  await assert.rejects(archive.read(work.id, -1))
  await assert.rejects(archive.read(work.id, 2))
  await assert.rejects(archive.read(work.id, 0.5))
  const file = join(dir, dataFile)
  raw[2] ^= 1
  await writeFile(file, raw)
  await assert.rejects(archive.read(work.id, 0))
  raw[2] ^= 1
  await writeFile(file, raw)
  await truncate(file, raw.byteLength - 2)
  await appendFile(join(dir, logFile), '{"end":')
  const recovery = new Archive(root)
  const [old] = await recovery.list()
  assert.equal(old.reason, 'recovered')
  assert.equal(old.frames, n * 8)
  assert.equal((await recovery.read(old.id, 1)).band.length, 2 * (old.frames - blockFrames))
  await recovery.remove(work.id)
  if (process.platform !== 'win32') {
    await symlink(temp, dir)
    await assert.rejects(archive.remove(work.id))
    await assert.rejects(archive.read(work.id, 0))
    await rm(dir)
  }
  let live = false,
    seq = 0,
    interrupt = 0
  const device = {
    beginCapture: () => {
      live = true
      return true
    },
    endCapture: () => {
      live = false
    },
    pullCapture: () => ({ ...make(500, seq++ % 9), state: live ? 2 : 3 }),
    poll: () => ({ frames: 900 }),
  }
  const rec = new Recorder(root, device, () => interrupt++)
  assert.equal(await rec.start({ ...source, revision: '' }), false)
  const start = rec.start(source)
  assert.equal(await rec.start(source), false)
  assert.equal(await start, true)
  rec.mark({ ...settings, mode: 'demo', paused: true })
  const end = await rec.stop('interrupted')
  assert.equal(end.reason, 'interrupted')
  assert.equal(interrupt, 1)
  const [stopped] = await archive.list()
  assert.equal(stopped.reason, 'interrupted')
  assert.equal(stopped.pauses, 1)
  await archive.remove(stopped.id)
  // 在第一个片段落盘后模拟空间用尽，不占满真实磁盘。
  let resolveFailure
  const fault = new Promise((resolve) => {
    resolveFailure = resolve
  })
  const broken = new Recorder(root, device, resolveFailure)
  assert.ok(await broken.start(source))
  broken.active.writer.append = async () => {
    throw Object.assign(Error('写入失败'), { code: 'ENOSPC' })
  }
  const outcome = await fault
  assert.equal(outcome.reason, 'storage')
  assert.equal(outcome.frames, 500)
  const [partial] = await archive.list()
  assert.equal(partial.reason, 'storage')
  assert.equal((await archive.read(partial.id, 0)).lead.length, 1000)
  await archive.remove(partial.id)

  // 模拟迟到的媒体块。跨两秒读取边界，单声道和双声道都按设备帧归位。
  const media = await createWriter(root, source)
  const leadOnly = make(blockFrames, 1)
  await media.append(leadOnly, [])
  await media.append(leadOnly, [])
  await media.appendMedia(701, {
    at: 701 + blockFrames - 2,
    samples: Float32Array.of(0.2, 0.2, 0.3, 0.3, 0.4, 0.4),
  })
  await media.appendMedia(701, { at: 701 + blockFrames + 1, samples: Float32Array.of(0.5, -0.5) })
  await media.finish('saved', true)
  const [mixed] = await archive.list()
  assert.equal(mixed.frames, blockFrames * 2)
  assert.ok(mixed.band && mixed.missingMedia)
  const first = await archive.read(mixed.id, 0),
    second = await archive.read(mixed.id, 1)
  assert.deepEqual(first.band.subarray(-4), Float32Array.of(0.2, 0.2, 0.3, 0.3))
  assert.deepEqual(second.band.subarray(0, 4), Float32Array.of(0.4, 0.4, 0.5, -0.5))
  assert.equal(second.lead[2], leadOnly.samples[4])
  await archive.remove(mixed.id)

  // 原生伴奏实际生效的窗口里，以设备音频为准，包括音轨里的静音采样。
  const overlap = await createWriter(root, source)
  const base = make(100, 3)
  base.events = Float64Array.of(
    0,
    5,
    0,
    0,
    0,
    0,
    721 / rate,
    1,
    0,
    0,
    0,
    -1,
    40,
    6,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    -1,
  )
  await overlap.append(base, [])
  await overlap.appendMedia(701, { at: 701, samples: new Float32Array(200).fill(0.25) })
  await overlap.finish('saved')
  const switched = await archive.read(overlap.id, 0)
  for (let i = 0; i < 100; i++)
    assert.equal(switched.band[i * 2], i >= 20 && i < 40 ? base.samples[i * 4 + 2] : 0.25)
  await archive.remove(overlap.id)
  // 六分钟静音等待只占用时间索引。首尾各 250 毫秒的测试信号必须保持帧对齐。
  const long = await createWriter(root, source)
  const signal = make(rate / 4, 8)
  const silence = { ...make(rate / 4), events: new Float64Array() }
  for (let i = 0; i < 1440; i++) await long.append(i === 0 || i === 1439 ? signal : silence, [])
  await long.finish('saved')
  const [six] = await archive.list()
  assert.equal(six.frames, rate * 360)
  assert.ok(six.bytes < 1024 * 1024)
  const head = await archive.read(six.id, 0)
  const tail = await archive.read(six.id, 179)
  assert.deepEqual(head.band.subarray(0, rate / 2), tail.band.subarray(-rate / 2))
  assert.ok(head.band.subarray(rate / 2).every((v) => v === 0))
  assert.ok(tail.lead.subarray(0, -rate / 2).every((v) => v === 0))
  await archive.remove(six.id)
  await checkWave(load, temp, root, source)
  await checkAlignment(load, temp, root, source)
  await checkCalibration(load, packaged, root, source)
  assert.deepEqual(await readdir(root), [])
  console.log(
    '通过九种声道布局、无损回读、空间节省、越界拒绝、损坏检测、尾部恢复、磁盘不足、中断保存和六分钟首尾对齐',
    rate,
  )
} finally {
  await rm(temp, { recursive: true, force: true })
}
