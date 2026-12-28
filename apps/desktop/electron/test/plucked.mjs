import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export function verifyPlucked(load) {
  const bin = readFileSync(load.resolve('./renderer/banks/FluidR3.bin'))
  const data = JSON.parse(bin.toString('utf8', 6, 6 + Number(bin.subarray(0, 6))))
  const { openAudio } = load('./audio.js')
  const audio = openAudio('offline', undefined, new Set(['acoustic', 'box']))
  try {
    let id = 0
    for (const tone of ['acoustic', 'box']) {
      const keys = new Set([21, ...data[tone].map(([midi]) => midi), 108])
      let peak = 0
      let tail = 0
      for (const midi of keys) {
        const note = {
          tone,
          midi,
          id: ++id,
          manual: true,
          at: 0,
          offset: 0,
          duration: 60,
          velocity: 88,
        }
        assert.ok(audio.command({ type: 'strike', note }))
        const energy = (frames) => {
          const block = audio.render(frames)
          let sum = 0
          for (let i = 0; i < frames * 2; i += 2) {
            const sample = block[i]
            assert.ok(Number.isFinite(sample) && sample === block[i + 1])
            peak = Math.max(peak, Math.abs(sample))
            sum += sample * sample
          }
          return Math.sqrt(sum / frames)
        }
        const attack = energy(1200)
        if (tone === 'box') assert.ok(audio.command({ type: 'release', id }))
        const ring = energy(8400)
        assert.ok(attack > 0.00001 && ring > 0.00001, tone + ' 起音过小 ' + midi)
        energy(48000)
        const rest = energy(24000) / Math.max(attack, ring)
        tail = Math.max(tail, rest)
        assert.ok(rest < 0.55, tone + ' 余音过强 ' + midi + ' ' + rest)
        for (let i = 0; i < (tone === 'box' ? 1 : 5); ++i) energy(48000)
        assert.equal(energy(4800), 0)
        assert.equal(audio.poll().voices, 0)
      }
      assert.ok(peak < 0.94 && !audio.poll().dropped)
      console.log('通过拨弦音色', tone, { zones: data[tone].length, keys: keys.size, peak, tail })
    }
  } finally {
    audio.close()
  }
}
