import assert from 'node:assert/strict'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export function parseWave(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(bytes.readUInt32LE(16), 16)
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), 2)
  assert.equal(bytes.readUInt32LE(24), 44100)
  assert.equal(bytes.readUInt32LE(28), 176400)
  assert.equal(bytes.readUInt16LE(32), 4)
  assert.equal(bytes.readUInt16LE(34), 16)
  assert.equal(bytes.toString('ascii', 36, 40), 'data')
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44)
  return (bytes.length - 44) / 4
}

export async function checkWave(load, dir, root, source) {
  const { createWriter } = load('./takes/archive/writer.js')
  const { encodeWave } = load('./takes/export/wav.js')
  const { Archive } = load('./takes/archive/archive.js')
  const arc = new Archive(root)
  const writer = await createWriter(root, { ...source, voiceRate: 48000 })
  const rate = 48000,
    total = rate * 4 + 137
  const sine = (i, hz, r = rate) => Math.sin((i * 2 * Math.PI * hz) / r)
  for (let start = 0; start < total; start += 12000) {
    const n = Math.min(12000, total - start)
    const samples = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      samples[i * 4] = 0.84 * sine(i + start, 440)
      samples[i * 4 + 1] = 0.46 * sine(i + start, 660)
      samples[i * 4 + 2] = 0.81 * sine(i + start, 440)
      // 高于输出奈奎斯特频率，离线重采样应滤掉这一分量。
      samples[i * 4 + 3] = 0.42 * sine(i + start, 23400)
    }
    await writer.append({ origin: 400, state: 2, samples, events: new Float64Array() }, [])
  }
  await writer.appendMedia(400, {
    at: 400 + rate * 2 - 100,
    voice: true,
    samples: new Float32Array(2400).fill(0.2),
  })
  await writer.finish('saved')
  const mix = { id: writer.id, levels: [100, 100, 0] }
  const before = await arc.read(writer.id, 1)
  const path = join(dir, 'mix.wav')
  const progress = []
  const info = await encodeWave(root, path, mix, (n) => progress.push(n))
  const out = await readFile(path)
  const n = parseWave(out)
  assert.equal(n, Math.round((total * 147) / 160))
  assert.equal(info.frames, n)
  assert.equal(info.bytes, out.length)
  assert.ok(progress.at(-1) === 99 && progress.every((v, i) => !i || v > progress[i - 1]))
  // 最后一帧接近波峰后骤停，滤波后的末尾高于 1.65 的原始峰值，必须计入保护。
  assert.ok(info.peak > 1.727 && info.peak < 1.729 && info.gain < 1, JSON.stringify(info))
  assert.ok(Math.abs(info.peak * info.gain - 0.97) < 1e-7)
  assert.ok(
    Array.from({ length: 16 }, (_, i) =>
      Math.abs(out.readInt16LE(out.length - 4 * (1 + i)) / 32768),
    ).some((x) => x > 0.969),
  )
  let peak = 0,
    diff = 0
  for (let i = 0; i < n; i++) {
    const l = out.readInt16LE(44 + i * 4) / 32768,
      r = out.readInt16LE(46 + i * 4) / 32768
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    if (i >= 80 && i < n - 80)
      diff = Math.max(
        diff,
        Math.abs(l - info.gain * 1.65 * sine(i, 440, 44100)),
        Math.abs(r - info.gain * 0.46 * sine(i, 660, 44100)),
      )
  }
  assert.ok(peak < 0.971 && peak > 0.969 && diff < 0.0002, JSON.stringify({ peak, diff }))
  if (process.platform === 'darwin') {
    const aiff = join(dir, 'decode.aiff')
    const summary = execFileSync('/usr/bin/afinfo', [path], { encoding: 'utf8' })
    assert.match(summary, /44100/)
    execFileSync('/usr/bin/afconvert', ['-f', 'AIFF', '-d', 'BEI16', path, aiff])
    const decoded = await readFile(aiff)
    const chunk = decoded.indexOf('SSND')
    assert.ok(chunk > 0)
    const data = chunk + 16 + decoded.readUInt32BE(chunk + 8)
    assert.equal(decoded.readUInt32BE(chunk + 4) - 8, n * 4)
    for (let i = 0; i < n * 2; i++)
      assert.equal(decoded.readInt16BE(data + i * 2), out.readInt16LE(44 + i * 2))
    console.log('通过系统独立解码，双声道逐样本一致')
  }
  const voice = join(dir, 'voice.wav')
  const single = await encodeWave(root, voice, { ...mix, levels: [0, 0, 50] }, () => {})
  const voiceData = await readFile(voice)
  assert.equal(single.gain, 1)
  assert.equal(voiceData.readInt16LE(44), 0)
  assert.equal(voiceData.readInt16LE(voiceData.length - 2), 0)
  const middle = voiceData.readInt16LE(44 + 44100 * 2 * 4)
  assert.ok(Math.abs(middle / 32768 - 0.1) < 0.0001)
  assert.equal(await encodeWave(root, path, { ...mix, levels: [0, 0, 0] }, () => {}), null)
  await assert.rejects(encodeWave(root, path, { ...mix, levels: [-1, 0, 1] }, () => {}))
  await assert.rejects(encodeWave(root, path, mix, () => {}))
  assert.deepEqual(await readFile(path), out)
  assert.deepEqual(await arc.read(writer.id, 1), before)
  const { publishWave } = load('./takes/export/publishWave.js')
  const prior = (await readdir(dir)).sort()
  for (const action of ['cancel', 'storage', 'error', 'truncated', 'ok']) {
    const control = new globalThis.AbortController()
    const task = publishWave(path, control.signal, async (temp) => {
      await writeFile(temp, action === 'ok' ? voiceData : voiceData.subarray(0, 44))
      assert.ok((await readFile(path)).equals(out))
      if (action === 'cancel') control.abort()
      if (action === 'storage') return { status: 'storage' }
      if (action === 'error') throw Error('中途断开')
      return { status: 'saved', info: single }
    })
    if (action === 'error' || action === 'truncated') await assert.rejects(task)
    else
      assert.equal(
        (await task).status,
        action === 'ok' ? 'saved' : action === 'storage' ? 'storage' : 'cancelled',
      )
    assert.ok((await readFile(path)).equals(action === 'ok' ? voiceData : out))
    assert.deepEqual((await readdir(dir)).sort(), prior)
  }
  await assert.rejects(
    encodeWave(root, path, { ...mix, levels: new Array(3) }, () => {}),
    /无效音量/,
  )
  await arc.remove(writer.id)
  console.log('通过 44.1 kHz PCM、整段峰值保护、单轨导出、高频抑制、分块衔接及文件保护', {
    frames: n,
    peak,
    diff,
  })
}
