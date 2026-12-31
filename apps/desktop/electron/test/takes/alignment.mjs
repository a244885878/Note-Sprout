import assert from 'node:assert/strict'
import { readFile, writeFile, readdir, unlink, symlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { parseWave } from './wav.mjs'

export async function checkAlignment(load, dir, root, source) {
  const { createWriter, logFile, dataFile, mixFile, pendingMix } = load('./takes/archive/writer.js')
  const { Archive } = load('./takes/archive/archive.js')
  const { encodeWave } = load('./takes/export/wav.js')
  const { rate, blockFrames } = load('./takes/model.js')
  const arc = new Archive(root)
  const writer = await createWriter(root, { ...source, voiceRate: rate })
  const { id } = writer
  const folder = join(root, id)
  const hash = async () =>
    Promise.all(
      [logFile, dataFile].map(async (file) =>
        createHash('sha256')
          .update(await readFile(join(folder, file)))
          .digest('hex'),
      ),
    )
  const total = 10 * rate + 1
  for (let i = 0; i < total; i += 24000) {
    const samples = new Float32Array(4 * Math.min(total - i, 24000))
    samples[0] = samples[1] = 0.03
    samples[2] = samples[3] = -0.03
    await writer.append({ state: 2, origin: 0, samples, events: new Float64Array() }, [])
  }
  const taps = [10000, 100000, 101000, 196000, 250000, 380000, 474000]
  for (const frame of taps) {
    const pulse = new Float32Array(512)
    for (let i = 0; i < 256; i++) {
      const x = (i - 128) / 16
      pulse[2 * i] = pulse[2 * i + 1] = 0.5 * Math.exp(-x * x)
    }
    await writer.appendMedia(0, { voice: true, at: frame - 128, samples: pulse })
  }
  await writer.finish('saved')
  const before = await hash()
  const timing = { offsetMs: -100, driftMs: 30 }
  const mix = { id, levels: [0, 0, 75], alignment: timing }
  const read = async (settings) => {
    const result = new Float32Array(total)
    for (const index of [2, 4, 0, 3, 5, 1]) {
      const raw = await arc.read(id, index)
      const shifted = await arc.read(id, index, settings)
      assert.ok(
        raw.lead.every((n, i) => n === shifted.lead[i]) &&
          raw.band.every((n, i) => n === shifted.band[i]),
      )
      for (let j = 0; j < shifted.voice.length; j += 2) {
        assert.equal(shifted.voice[j], shifted.voice[j + 1])
        result[index * blockFrames + j / 2] = shifted.voice[j]
      }
    }
    return result
  }
  const peaks = (values) => {
    const out = []
    for (let i = 1; i < values.length - 1; i++)
      if (values[i] > 0.25 && values[i] > values[i - 1] && values[i] >= values[i + 1]) out.push(i)
    return out
  }
  assert.deepEqual(peaks(await read()), taps)
  const locations = taps.map((n) => Math.round(n * 1.003) - 4800)
  const shifted = await read(timing)
  assert.deepEqual(peaks(shifted), locations)
  for (const n of locations) assert.ok(Math.abs(shifted[n] - 0.5) < 1e-7)
  assert.deepEqual(
    peaks(await read({ offsetMs: 500, driftMs: 0 })),
    taps.slice(0, -1).map((n) => n + 24000),
  )
  assert.deepEqual(
    peaks(await read({ offsetMs: -500, driftMs: -30 })),
    taps.slice(1).map((n) => Math.round(n * 0.997) - 24000),
  )
  const output = join(dir, 'timing.wav')
  await encodeWave(root, output, mix, () => {})
  const bytes = await readFile(output)
  const pcm = new Float32Array(parseWave(bytes))
  for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readInt16LE(44 + 4 * i) / 32768
  const distances = peaks(pcm).map((n, i) => Math.abs(n - (locations[i] * 147) / 160))
  assert.ok(
    distances.length === taps.length && Math.max(...distances) < 1,
    JSON.stringify(distances),
  )
  await arc.saveMix(mix)
  const reopened = new Archive(root)
  const restored = await reopened.describe(id)
  assert.deepEqual(restored.mix, { levels: mix.levels, alignment: timing })
  const path = join(folder, mixFile)
  assert.deepEqual((await readdir(folder)).sort(), [mixFile, logFile, dataFile].sort())
  for (const alignment of [
    null,
    {},
    true,
    { offsetMs: 501, driftMs: 0 },
    { ...timing, driftMs: 51 },
    { ...timing, driftMs: NaN },
  ]) {
    await assert.rejects(arc.read(id, 0, alignment))
    await assert.rejects(arc.saveMix({ ...mix, alignment }))
  }
  await assert.rejects(arc.saveMix({ ...mix, id: '../' }))
  await assert.rejects(arc.saveMix({ ...mix, levels: [0, 0, 101] }))
  await writeFile(path, '{"version":')
  const invalid = await new Archive(root).describe(id)
  assert.ok(invalid.invalidMix && !invalid.mix)
  assert.deepEqual(peaks(await read()), taps)
  await writeFile(join(folder, pendingMix), 'interrupted')
  await arc.saveMix(mix)
  assert.ok(!(await readdir(folder)).includes(pendingMix))
  if (process.platform !== 'win32') {
    await unlink(path)
    await symlink(join(folder, logFile), path)
    assert.ok((await new Archive(root).describe(id)).invalidMix)
    await arc.saveMix(mix)
  }
  assert.deepEqual(before, await hash())
  await arc.remove(id)
  assert.ok(!(await readdir(root)).includes(id))
  console.log(
    '通过人声提前、延后、首尾漂移、跨块定位、混音恢复和原轨保护，导出最大偏差（采样帧）',
    Math.max(...distances),
  )
}
