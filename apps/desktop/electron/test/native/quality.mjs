import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fft, getHannWindow } from '../../../public/engine/fft.js'

// 用实际打包采样的基准键检查整个发声链路。向上大幅移调会改变源带宽，
// 另在原生测试中用频率已知的独立标记验证。所有 PCM 只在内存中使用。
const size = 4096
const hann = getHannWindow(size)
const input = new Float32Array(size)
const real = new Float32Array(size)
const imaginary = new Float32Array(size)
function measure(pcm, boundary) {
  let image = 0,
    upper = 0,
    power = 0
  for (let i = 0; i + size <= pcm.length / 2; i += 1024) {
    for (const ch of [0, 1]) {
      for (let j = 0; j < size; j++) input[j] = pcm[(i + j) * 2 + ch] * hann[j]
      fft(real, imaginary, input, size)
      for (let k = 0; k <= size / 2; k++) {
        const hz = (k * 48000) / size
        const energy = real[k] ** 2 + imaginary[k] ** 2
        power += energy
        if (hz > boundary) image += energy
        if (hz >= 16000) upper += energy
      }
    }
  }
  assert.ok(Number.isFinite(power) && power > 1, '待测音符没有发声或存在非有限值')
  const db = (x) => 10 * Math.log10(Math.max(1e-20, x / power))
  return { image: db(image), upper: db(upper) }
}
function median(a) {
  const sorted = a.slice().sort((x, y) => x - y)
  return (sorted[Math.floor((a.length - 1) / 2)] + sorted[Math.floor(a.length / 2)]) / 2
}

export function verifySpectrum(load, labels) {
  const { openAudio } = load('./audio.js')
  const engine = openAudio('offline', undefined, new Set(Object.keys(labels)))
  const keys = {}
  const images = []
  let count = 0
  try {
    for (const name of ['FluidR3', 'Folk']) {
      const bin = readFileSync(load.resolve('./renderer/banks/' + name + '.bin'))
      Object.assign(keys, JSON.parse(bin.toString('utf8', 6, 6 + Number(bin.subarray(0, 6)))))
    }
    for (const [tone, label] of Object.entries(labels)) {
      assert.ok(keys[tone]?.length, '缺少采样 ' + label)
      for (const [midi, hz] of keys[tone]) {
        const note = {
          id: ++count,
          tone,
          midi,
          manual: false,
          velocity: 73,
          at: engine.poll().seconds,
          duration: 0.6,
          offset: 0,
        }
        assert.ok(engine.command({ type: 'strike', note }))
        const speed = (440 * 2 ** ((midi - 69) / 12)) / hz
        // 留出 500 Hz 过渡带，另外检查远离截止频率的镜像。
        const { image, upper } = measure(engine.render(24000), 12000 * speed + 500)
        assert.ok(
          image < -35 && upper < -80,
          `${label} ${midi} 带外 ${image.toFixed(2)} dB，高频 ${upper.toFixed(2)} dB`,
        )
        images.push(image)
        assert.ok(engine.command({ type: 'silence' }))
        engine.render(2000)
      }
    }
    const status = engine.poll()
    assert.equal(status.dropped, 0)
    assert.equal(status.started, count)
    assert.ok(status.peak < 0.93)
    console.log(
      '通过原采样键频谱检查，音色数、琴键数、带外能量占比中位数（dB）',
      Object.keys(labels).length,
      count,
      median(images).toFixed(2),
    )
  } finally {
    engine.close()
  }
}
