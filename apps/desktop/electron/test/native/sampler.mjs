import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const audio = createRequire(import.meta.url)(process.argv[2])
const rate = 48000

// 只调用离线接口，测试不创建设备或输出音频文件。
function render(zone, profile, seconds, offset = 0, size = rate, route = 'piano') {
  const { wave, frames, loop, hz, key, channels, tuning } = zone
  assert.equal(audio.init(1), 1)
  try {
    const index = audio.zone(wave, frames, channels, loop, hz)
    assert.equal(index, 0)
    if (tuning) {
      const configure = route === 'piano' ? audio.piano : audio.tuning
      assert.equal(configure(index, new Float64Array(tuning.flat())), 1)
    }
    assert.equal(audio.send(8, 0, profile, 0, 0, 0, 0, 0, 0), 1)
    const lead = route === 'lead'
    assert.equal(
      audio.send(0, 1, index, key, lead ? 0 : 1, 0, seconds, offset, 82, ...(lead ? [0, 0.1] : [])),
      1,
    )
    // 改回原声时已触发的按键不应变调。
    assert.equal(audio.send(8, 0, 0, 0, 0, 0, 0, 0, 0), 1)
    const length = Math.round((seconds - offset) * rate)
    const out = new Float32Array(length * 2)
    for (let i = 0; i < length; i += size) out.set(audio.render(Math.min(size, length - i)), i * 2)
    assert.equal(audio.piano(index, new Float64Array()), 0)
    assert.equal(audio.status().started, 1)
    assert.equal(audio.status().dropped, 0)
    return out
  } finally {
    audio.close()
  }
}

function checkTuning() {
  // 主体和循环段都是完整周期。比较末秒的过零数，核对校正方向和持续音。
  const pcm = Int16Array.from({ length: 9600 }, (_, i) =>
    Math.round(20000 * Math.sin((2 * Math.PI * 445 * i) / 24000)),
  )
  const cents = 1200 * Math.log2(440 / 445)
  const zone = {
    wave: new Uint8Array(pcm.buffer),
    frames: pcm.length,
    loop: 4800,
    key: 69,
    hz: 440,
    channels: 1,
    tuning: [
      [0.02, 0],
      [0.12, cents],
      [0.2, cents],
    ],
  }
  function pitch(out) {
    let count = 0
    for (let i = rate * 2; i < out.length; i += 2) if (out[i - 2] < 0 && out[i] >= 0) count++
    return count
  }
  const original = render(zone, 0, 2)
  assert.equal(pitch(original), 445)
  assert.equal(pitch(render(zone, 1, 2)), 440)
  const both = render(zone, 3, 2)
  assert.equal(pitch(both), 440)
  assert.deepEqual(both, render(zone, 3, 2, 0, 173))
  assert.deepEqual(original, render({ ...zone, tuning: undefined }, 3, 2, 0, 128))
  for (const offset of [0.01, 0.065, 0.125, 0.75]) {
    const seek = render(zone, 3, 2, offset, 129)
    for (let i = 240; i < seek.length; i++)
      assert.ok(Math.abs(seek[i] - both[both.length - seek.length + i]) < 2e-6)
  }
  // 乐器分区有独立的校音路径，钢琴开关和录音伴奏之外的手弹均不受影响。
  const lead = render(zone, 0, 2, 0, rate, 'lead')
  assert.equal(pitch(lead), 440)
  assert.deepEqual(lead, render(zone, 3, 2, 0, 133, 'lead'))
  assert.deepEqual(original, render(zone, 3, 2, 0, 151, 'manual'))
  const resumed = render(zone, 0, 2, 0.07, 173, 'lead')
  for (let i = 240; i < resumed.length; ++i)
    assert.ok(Math.abs(resumed[i] - lead[lead.length - resumed.length + i]) < 2e-6)
  audio.init(1)
  audio.zone(zone.wave, pcm.length, 1, 4800, 440)
  const scratch = new Float32Array(260).fill(1)
  const block = scratch.subarray(2, 258)
  for (const invalid of [
    null,
    new Float64Array(256),
    scratch,
    block.subarray(1),
    new Uint8Array(1024),
  ])
    assert.throws(() => audio.render(128, invalid))
  assert.equal(audio.status().frames, 0)
  assert.equal(audio.render(128, block), block)
  assert.equal(audio.status().frames, 128)
  assert.ok(block.every((value) => value === 0))
  assert.deepEqual([scratch[0], scratch[1], scratch[258], scratch[259]], [1, 1, 1, 1])
  assert.equal(audio.send(8, 0, 256, 0, 0, 0, 0, 0, 0), 0)
  audio.close()
  audio.init(1)
  assert.equal(audio.zone(zone.wave, pcm.length, 1, 4800, 440), 0)
  for (const points of [
    [0.1, 0, 0, 1],
    [0.3, NaN],
    [0.01, 200],
    [0.6, 10],
  ]) {
    assert.equal(audio.piano(0, new Float64Array(points)), 0)
    assert.equal(audio.tuning(0, new Float64Array(points)), 0)
  }
  for (const points of [new Uint8Array(), new Float64Array(1), new Float64Array(130)]) {
    assert.throws(() => audio.piano(0, points))
    assert.throws(() => audio.tuning(0, points))
  }
  assert.equal(audio.tuning(0, new Float64Array(zone.tuning.flat())), 1)
  assert.equal(audio.pluck(0, 1), 0)
  assert.equal(audio.piano(0, new Float64Array()), 0)
  audio.close()
  console.log('PASS: piano 445 -> 440 Hz, seeks, block sizes, unaffected instruments, input bounds')
}

function energy(pcm) {
  let sum = 0
  for (let i = pcm.length - rate * 2; i < pcm.length; i++) sum += pcm[i] ** 2
  return sum
}

function checkBanks() {
  let total = 0,
    tuned = 0
  const losses = []
  const levels = []
  for (const bank of ['FluidR3', 'Grand']) {
    const data = readFileSync(new URL('../../../src/assets/' + bank + '.bin', import.meta.url))
    const offset = 6 + Number(data.subarray(0, 6))
    for (const [name, items] of Object.entries(JSON.parse(data.toString('utf8', 6, offset)))) {
      if (bank === 'FluidR3' && name !== 'piano') continue
      for (const [key, hz, start, frames, loop, tuning, channels = 1] of items) {
        const begin = offset + start
        const zone = {
          key,
          hz,
          frames,
          loop,
          tuning,
          channels,
          wave: Uint8Array.from(data.subarray(begin, begin + frames * channels * 2)),
        }
        const original = render(zone, 0, 5),
          corrected = render(zone, 1, 5),
          decay = render(zone, 2, 5)
        const changed = corrected.some((v, i) => v !== original[i])
        assert.equal(
          changed,
          tuning.some(([, cents]) => cents !== 0),
        )
        if (changed) tuned++
        total++
        const head = Math.floor((((2 * rate * loop) / 24000) * hz) / (440 * 2 ** ((key - 69) / 12)))
        assert.deepEqual(original.subarray(0, head), decay.subarray(0, head))
        const loss = 10 * Math.log10(energy(original) / energy(decay))
        assert.ok(loss > 5 && loss < 65)
        losses.push(loss)
        const wet = render(zone, 32, 1)
        const one = original.subarray(0, wet.length)
        const residual = wet.map((value, i) => value - one[i])
        const db = 10 * Math.log10(energy(residual) / energy(one))
        assert.ok(Number.isFinite(db) && db < -12, '共鸣成分过强或无效')
        levels.push(db)
      }
    }
  }
  assert.equal(total, 53)
  assert.equal(tuned, 51)
  console.log(
    'PASS: resonance / dry (0–1s) dB',
    Math.min(...levels).toFixed(1),
    Math.max(...levels).toFixed(1),
  )
  console.log(
    'PASS: piano zones',
    total,
    'corrected',
    tuned,
    'tail attenuation (4–5s) dB',
    Math.min(...losses).toFixed(1),
    Math.max(...losses).toFixed(1),
  )
}
function longRun() {
  const pcm = Int16Array.from({ length: 4800 }, (_, i) =>
    Math.round(20000 * Math.sin((2 * Math.PI * 440 * i) / 24000)),
  )
  assert.equal(audio.init(1), 1)
  try {
    const zone = audio.zone(new Uint8Array(pcm.buffer), pcm.length, 1, 2400, 440)
    assert.equal(audio.piano(zone, new Float64Array()), 1)
    assert.equal(audio.send(8, 0, 32, 0, 0, 0, 0, 0, 0), 1)
    assert.equal(audio.send(3, 0, 0, 0, 1, 0, 0, 0, 1), 1)
    let id = 0
    let stable
    const start = performance.now()
    for (let second = 0; second < 360; second++) {
      for (let i = 0; i < 8; i++)
        assert.equal(audio.send(0, ++id, zone, 69, 0, second + i / 8, 0.08, 0, 105), 1)
      const out = audio.render(rate)
      const power = energy(out)
      assert.ok(Number.isFinite(power) && power > 0)
      if (second === 4) stable = power
      if (stable) assert.ok(Math.abs(power / stable - 1) < 1e-5)
    }
    assert.equal(audio.status().started, id)
    assert.equal(audio.status().dropped, 0)
    assert.equal(audio.status().frames, 360 * rate)
    assert.ok(audio.status().peak < 0.95)
    // 最后一击从 359.875 秒开始，80 毫秒键长再加 110 毫秒收尾。
    // 共鸣上限从最后一帧干声算起，到 362.065 秒时结束。
    audio.render(rate)
    audio.render(rate)
    assert.ok(
      audio
        .render(4800)
        .subarray(2 * 3360)
        .every((x) => x === 0),
    )
    console.log(
      'PASS: resonance 360s, 2880 strikes, silence, offline ms',
      Math.round(performance.now() - start),
    )
  } finally {
    audio.close()
  }
}
checkTuning()
checkBanks()
longRun()
