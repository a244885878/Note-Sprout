import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkCalibration(load, packaged, root, source) {
  const { estimate, calibrationFrames, pulses, probe } = load('./takes/capture/calibration.js')
  const { rate, source: validate } = load('./takes/model.js')
  const { createWriter } = load('./takes/archive/writer.js')
  const { Archive } = load('./takes/archive/archive.js')
  const native = createRequire(join(packaged, 'main.js'))
  const { render } = native('./preview/render.js')
  const ref = render({ frames: 4096, notes: [probe] })
  const raw = render({
    frames: calibrationFrames,
    notes: pulses.map((frame) => ({ ...probe, at: frame / rate })),
  })
  function room(
    ms,
    { inverted = false, noise = 0.0002, echo = 0.23, drop = [], jitter = [0, 0, 0, 0, 0, 0] } = {},
  ) {
    const out = new Float32Array(calibrationFrames)
    let seed = 123
    for (let i = 0; i < out.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      out[i] = noise * (seed / 2147483648 - 1)
    }
    for (const [k, at] of pulses.entries()) {
      if (drop.includes(k)) continue
      const first = at + Math.round(((ms + jitter[k]) * rate) / 1000)
      for (let j = 0; j < 3400; j++) {
        const s =
          (raw[(at + j) * 2] * 0.8 + raw[(at + j - 1) * 2] * 0.2) * (inverted ? -0.35 : 0.35)
        out[first + j] += s
        out[first + j + 540] += s * echo
      }
    }
    return out
  }
  const sample = { ...source, voiceRate: rate, voiceOffsetMs: -82 }
  assert.equal(validate(sample).voiceOffsetMs, -82)
  for (const v of [1, -401, NaN, '-50', 0.75])
    assert.equal(validate({ ...sample, voiceOffsetMs: v }), null)
  assert.equal(validate({ ...source, voiceOffsetMs: -100 }), null)
  const measured = []
  for (const delay of [0, 7, 33, 82, 145, 260, 397]) {
    const result = estimate(room(delay, { inverted: delay % 2 === 1, drop: [1] }), ref)
    assert.ok(
      result && result.matches === 5 && result.offsetMs === -delay,
      JSON.stringify({ delay, result }),
    )
    measured.push(-result.offsetMs || 0)
  }
  const stable = estimate(room(82, { jitter: [0, 1, 0, -1, 0, 32] }), ref)
  assert.ok(stable?.matches === 5 && stable.offsetMs === -82 && stable.spreadMs === 2)
  const speech = new Float32Array(calibrationFrames)
  for (let i = 0; i < speech.length; i++)
    speech[i] = 0.08 * Math.sin((2 * Math.PI * i * 720) / rate)
  for (const input of [
    speech,
    new Float32Array(calibrationFrames),
    room(127, { drop: [2, 3] }),
    room(50, { echo: 1 }),
    room(43, { jitter: [0, 3, 7, 11, 14, 17] }),
    room(431),
    room(60).fill(1, 50000, 50200),
  ])
    assert.equal(estimate(input, ref), null)
  const writer = await createWriter(root, sample)
  await writer.append(
    { state: 2, origin: 0, samples: new Float32Array(rate * 4), events: new Float64Array() },
    [],
  )
  await writer.appendMedia(0, {
    voice: true,
    at: rate / 2,
    samples: new Float32Array(480).fill(0.1),
  })
  await writer.finish('saved')
  const arc = new Archive(root)
  const work = await arc.describe(writer.id)
  assert.equal(work.mix.alignment.offsetMs, -82)
  assert.equal((await readdir(join(root, writer.id))).length, 2)
  await arc.saveMix({
    id: writer.id,
    levels: [100, 100, 100],
    alignment: { offsetMs: 0, driftMs: 0 },
  })
  assert.equal((await new Archive(root).describe(writer.id)).mix.alignment.offsetMs, 0)
  await arc.remove(writer.id)
  console.log(
    '通过原生节拍、反相、噪声、漏拍、回声、漂移与拒绝不可信结果，测得延迟（毫秒）',
    measured,
  )
}
