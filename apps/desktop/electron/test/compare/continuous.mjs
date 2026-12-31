import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

// 内存中连续渲染一路，按固定的 2017 帧窗口分段测量，不保留整曲 PCM。
export function continuous(load, notes, frames) {
  const { openAudio } = load('./audio.js')
  const { offlineSide } = load('./whole/wholeEngine.js')
  const { blockFrames, rate, meter } = load('./meter.js')
  const digest = () => createHash('sha256')
  const reference = digest()
  const state = meter(frames)
  const engine = openAudio('offline')
  try {
    const scratch = new Float32Array(2017 * 2)
    let index = 0
    let cursor = 0
    for (let start = 0; start < frames; start += 2017) {
      const end = Math.min(start + 2017, frames)
      while (cursor < end) {
        engine.poll()
        const next = index < notes.length ? Math.round(notes[index].at * rate) : frames
        if (next === cursor) {
          const note = { ...notes[index], id: ++index, manual: false }
          assert.ok(engine.command({ type: 'strike', note }))
          continue
        }
        const until = Math.min(next, end)
        engine.render(until - cursor, scratch.subarray((cursor - start) * 2, (until - start) * 2))
        cursor = until
      }
      const pcm = scratch.subarray(0, (end - start) * 2)
      reference.update(pcm)
      state.append(pcm)
    }
    assert.equal(engine.poll().started, notes.length)
  } finally {
    engine.close()
  }
  const expected = state.finish()
  const stream = offlineSide({ notes, frames })
  try {
    const scan = stream.scan()
    assert.equal(scan.level, expected.level)
    assert.equal(scan.peak, expected.peak)
    assert.deepEqual(scan.activity, expected.activity)
    const n = Math.ceil(frames / blockFrames)
    const sequential = digest()
    const hashes = []
    for (let i = 0; i < n; i++) {
      const pcm = stream.read(i)
      sequential.update(pcm)
      hashes.push(digest().update(pcm).digest('hex'))
    }
    assert.equal(sequential.digest('hex'), reference.digest('hex'), '整曲与分块输出不一致')
    for (const pos of [Math.floor(n / 2), 0, n - 1, Math.floor(n / 3)]) {
      assert.equal(digest().update(stream.read(pos)).digest('hex'), hashes[pos], '回跳后音频变化')
    }
    console.log('连续播放、分块响度及前后定位一致。音频块', n, '帧数', frames)
  } finally {
    stream.close()
  }
}
