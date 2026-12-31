import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, statSync } from 'node:fs'
import { analyze } from '../../../src/importer/enhance/enhanceCore.ts'

const { review } = createRequire(import.meta.url)(process.argv[2])
const web = new WebAssembly.Module(
  readFileSync(new URL('../../../src/assets/Enhance.wasm', import.meta.url)),
)
const rate = 22050

function compare(pcm, notes, name) {
  const input = new Int32Array(notes.flat())
  const snapshot = pcm.slice()
  const table = []
  for (const [id, mode] of ['performance', 'timing', 'layers'].entries()) {
    const start = performance.now()
    const actual = review(pcm, input, id)
    const split = performance.now()
    const reference = analyze(web, { notes, pcm: pcm.buffer, mode })
    const end = performance.now()
    assert.equal(actual.length, notes.length * 4)
    let differences = 0
    for (let i = 0; i < notes.length; i++)
      if (reference[i].some((n, j) => actual[4 * i + j] !== n)) differences++
    table.push({
      mode,
      events: notes.length,
      differences,
      nativeMs: Math.round(split - start),
      webMs: Math.round(end - split),
    })
    assert.equal(differences, 0, name + ' 与网页复核结果不一致，模式 ' + mode)
  }
  const edges = review(pcm, input, 3)
  let moves = 0,
    repeats = 0,
    attack = 0,
    release = 0
  for (const [i, [on, off, key, velocity]] of notes.entries()) {
    const [pitch, level, end, start] = edges.subarray(4 * i, 4 * i + 4)
    assert.equal(pitch, key)
    assert.equal(level, velocity)
    attack = Math.max(attack, Math.abs(start - on))
    release = Math.max(release, Math.abs(end - off))
    assert.ok(end - start >= 30 && attack <= 20 && release <= 37)
    if (i === 0) assert.equal(start, on)
    else {
      assert.ok(edges[4 * i - 2] <= start)
      if (start !== on || edges[4 * i - 2] !== notes[i - 1][1]) {
        moves++
        if (key === notes[i - 1][2]) repeats++
      }
    }
    if (i === notes.length - 1) assert.equal(end, off)
  }
  console.log('交界建议及最大变化（毫秒）', { moves, repeats, attack, release })
  const estimates = review(pcm, input, 4)
  let changes = 0,
    uncertain = 0,
    unknown = 0
  for (const [i, note] of notes.entries()) {
    const [key, target, measured, confidence] = estimates.subarray(4 * i, 4 * i + 4)
    assert.equal(key, note[2])
    assert.ok(confidence >= 0 && confidence <= 1000 && measured >= 0 && measured <= 12700)
    if (!measured) {
      assert.equal(key, target)
      assert.equal(confidence, 0)
      unknown++
    } else if (key !== target) {
      assert.ok([1, 2, 12].includes(Math.abs(key - target)))
      assert.ok(Math.abs(measured - target * 100) <= 50 && confidence >= 760)
      changes++
    } else if (Math.abs(measured - key * 100) >= 50) uncertain++
  }
  console.log('基频估计、待确认与无证据', { changes, uncertain, unknown })
  const lead = review(pcm, input, 2)
  let suggestions = 0
  for (const [i, [on, off, key, velocity]] of notes.entries()) {
    const [candidate, level, end, start] = lead.subarray(4 * i, 4 * i + 4)
    assert.deepEqual([start, end, level], [on, off, velocity])
    if (key !== candidate) {
      assert.ok([3, 4, 5, 12].includes(Math.abs(candidate - key)))
      suggestions++
    }
  }
  console.log('叠唱复核建议', suggestions)
  assert.ok(pcm.every((value, i) => value === snapshot[i]))
  assert.ok(input.every((value, i) => value === notes[i >> 2][i % 4]))
  console.log('通过原生与网页逐项对照', name)
  console.table(table)
}

const key = new Int32Array([0, 160, 69, 65])
const tone = Int16Array.from({ length: rate }, (_, i) =>
  Math.round(7000 * Math.sin((2 * Math.PI * i * 440) / rate)),
)
const invalid = [
  [tone, key, -1],
  [tone, key, 2.5],
  [tone, key, NaN],
  [new Uint16Array(rate), key, 0],
  [new Int16Array(), key, 0],
  [new Int16Array(360 * rate + 1), key, 0],
  [tone, new Int32Array(32004), 0],
  [tone, new Uint32Array(key), 0],
  [tone, key.subarray(1), 1],
  ...[
    [0, 29, 69, 65],
    [0, 1001, 69, 65],
    [0, 170, 20, 65],
    [0, 200, 69, 128],
    [0, 200, 69, 65, 190, 300, 69, 75],
  ].map((fields) => [tone, new Int32Array(fields), 0]),
]
for (const args of invalid) assert.throws(() => review(...args))
// 整轨基频不能以已有音符为边界，否则漏掉的音永远不会进入复核。
const empty = new Int32Array()
assert.throws(() => review(tone, key, 5))
assert.throws(() => review(tone, empty, 0))
assert.throws(() => review(tone, empty, 6))
const track = review(tone, empty, 5)
assert.equal(track.length, 200)
assert.ok(track.slice(10, -10).every((cents) => Math.abs(cents - 6900) <= 4))
assert.ok(review(new Int16Array(rate), empty, 5).every((v) => v === 0))
assert.equal(review(new Int16Array(rate + 1), empty, 5).length, 201)
for (const offset of [0, 359000]) {
  const signal = new Int16Array(rate * (offset / 1000 + 1))
  signal.set(tone, signal.length - tone.length)
  compare(
    signal,
    [
      [0, 160, 69, 65],
      [180, 430, 68, 80],
      [490, 680, 69, 75],
      [690, 870, 69, 70],
    ].map(([start, end, ...rest]) => [start + offset, end + offset, ...rest]),
    '定时输入 ' + offset,
  )
}

// 可选的本机材料只打印计数和耗时。测试不生成中间音频，不改动曲谱。
const paths = process.argv.slice(3)
assert.equal(paths.length % 2, 0, '请成对传入 JSON 和单声道人声 WAV')
for (let i = 0; i < paths.length; i += 2) {
  assert.ok(
    statSync(paths[i]).size <= 4 * 1024 * 1024 &&
      statSync(paths[i + 1]).size <= 44 + 360 * rate * 2,
  )
  const data = JSON.parse(readFileSync(paths[i], 'utf8'))
  const wav = readFileSync(paths[i + 1])
  assert.ok(
    wav.toString('ascii', 0, 4) === 'RIFF' &&
      wav.toString('ascii', 8, 16) === 'WAVEfmt ' &&
      wav.readUInt16LE(20) === 1 &&
      wav.readUInt16LE(22) === 1 &&
      wav.readUInt32LE(24) === rate &&
      wav.readUInt16LE(34) === 16 &&
      wav.toString('ascii', 36, 40) === 'data' &&
      wav.readUInt32LE(40) === wav.length - 44,
  )
  const copy = Uint8Array.from(wav.subarray(44))
  compare(new Int16Array(copy.buffer), data.phrasing, '本机输入 ' + (i / 2 + 1))
}
