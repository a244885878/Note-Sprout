import assert from 'node:assert/strict'

// 比较原生输出中相隔 8 个周期的波形。取 650 毫秒覆盖多次揉弦，避免只测到颤音的波峰。
function detuning(samples, midi) {
  const period = (48000 * 8) / (440 * 2 ** ((midi - 69) / 12))
  // 平滑 1/5 个基频周期，降低高次泛音、弓噪对周期差的影响。
  const window = Math.max(1, Math.round(period / 40))
  const signal = new Float64Array(samples.length / 2)
  let sum = 0
  for (let i = 0; i < signal.length; ++i) {
    sum += samples[i * 2]
    if (i >= window) sum -= samples[(i - window) * 2]
    signal[i] = sum / window
  }
  const end = 0.65 * 48000
  let best = Infinity
  let cents = 0
  let energy = 0
  for (let i = window; i < end; i++) energy += signal[i] ** 2
  assert.ok(energy > 0.001)
  for (let shift = -45; shift <= 45; ++shift) {
    const delay = period * 2 ** (-shift / 1200)
    const whole = Math.floor(delay)
    const fraction = delay - whole
    let error = 0
    for (let i = window; i < end; i++) {
      const j = i + whole
      const next = signal[j] + fraction * (signal[j + 1] - signal[j])
      error += (signal[i] - next) ** 2
    }
    if (error < best) {
      best = error
      cents = shift
    }
  }
  return cents
}

export function verifyIntonation(openAudio) {
  const probes = new Map([
    ['violin', 74],
    ['cello', 55],
    ['erhu', 62],
    ['guzheng', 50],
    ['flute', 74],
  ])
  const engine = openAudio('offline', undefined, new Set(probes.keys()))
  const errors = {}
  let id = 0
  try {
    for (const [tone, midi] of probes) {
      const note = {
        id: ++id,
        tone,
        midi,
        velocity: 72,
        manual: false,
        at: engine.poll().seconds,
        duration: 1.8,
        offset: 0,
        leadRms: 0.1,
      }
      assert.ok(engine.command({ type: 'strike', note }))
      engine.render(48000)
      errors[tone] = detuning(engine.render(48000), midi)
    }
    assert.equal(engine.poll().dropped, 0)
    console.log('乐队示范持续音偏差（音分）', errors)
    for (const [tone, cents] of Object.entries(errors))
      assert.ok(Math.abs(cents) <= 5, tone + ' 持续音偏离目标 ' + cents + ' 音分')
  } finally {
    engine.close()
  }
}
