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
  const engine = openAudio('offline', undefined, new Set([...probes.keys(), 'harp', 'marimba']))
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
    verifyHammer(engine)
    assert.equal(engine.poll().dropped, 0)
    console.log('乐队示范持续音偏差（音分）', errors)
    for (const [tone, cents] of Object.entries(errors))
      assert.ok(Math.abs(cents) <= 5, tone + ' 持续音偏离目标 ' + cents + ' 音分')
  } finally {
    engine.close()
  }
}

// 测量相对目标频率的相位漂移。分开检查基频、二次泛音和两个声道。
function phaseDrift(pcm, hz, ch, end = 112) {
  function angle(ms) {
    let re = 0,
      im = 0
    for (let i = -960; i <= 960; i++) {
      const frame = ms * 48 + i
      const sample = pcm[frame * 2 + ch] * (1 + Math.cos((Math.PI * i) / 960))
      const phase = (2 * Math.PI * hz * frame) / 48000
      re += sample * Math.cos(phase)
      im -= sample * Math.sin(phase)
    }
    assert.ok(Math.hypot(re, im) > 1, '不能通过消掉基频来校音')
    return Math.atan2(im, re)
  }
  const shift = angle(end) - angle(26)
  return Math.atan2(Math.sin(shift), Math.cos(shift))
}

function verifyHammer(engine) {
  let id = 100
  const render = (tone, midi, demo) => {
    const note = {
      id: ++id,
      tone,
      midi,
      at: engine.poll().seconds,
      velocity: 70,
      duration: 0.35,
      offset: 0,
      manual: false,
      leadRms: 0.08,
      contour: demo ? { softness: 0, before: 0, after: 0.11, support: 0 } : undefined,
    }
    assert.ok(engine.command({ type: 'strike', note }))
    return engine.render(24000)
  }
  // 击弦噪声过后的 60 ms 中检查基频，避免把很短的噪声误当成整次拨弦的偏调。
  for (const [tone, keys] of Object.entries({ harp: [56, 63, 68], marimba: [60, 66] })) {
    for (const midi of keys) {
      const hz = 440 * 2 ** ((midi - 69) / 12)
      const slip = phaseDrift(render(tone, midi, true), hz, 0, 86)
      const cents = 1200 * Math.log2(1 + slip / (2 * Math.PI * hz * 0.06))
      assert.ok(
        Math.abs(cents) < (tone === 'harp' ? 4.5 : 2),
        tone + ' ' + midi + ' 起音偏移 ' + cents.toFixed(2) + ' 音分',
      )
    }
  }
  for (const tone of ['normal', 'gentle', 'firm']) {
    for (const midi of [57, 61]) {
      const raw = render(tone, midi, false)
      const shaped = render(tone, midi, true)
      assert.deepEqual(shaped.subarray(0, 96 * 3), raw.subarray(0, 96 * 3), '保留击弦瞬态')
      if (tone === 'firm') {
        assert.deepEqual(
          shaped.subarray(0, 96 * 90),
          raw.subarray(0, 96 * 90),
          '忽略基频稳定的力度层',
        )
        continue
      }
      const hz = 440 * 2 ** ((midi - 69) / 12)
      for (const ch of [0, 1]) {
        const original = Math.abs(phaseDrift(raw, hz, ch))
        const adjusted = Math.abs(phaseDrift(shaped, hz, ch))
        assert.ok(
          adjusted < 0.55 && adjusted < original * 0.55,
          tone + ' ' + midi + ' 声道 ' + ch + ' 起音漂移 ' + adjusted.toFixed(3),
        )
        assert.ok(
          Math.abs(phaseDrift(raw, 2 * hz, ch) - phaseDrift(shaped, 2 * hz, ch)) < 0.05,
          '保留二次泛音',
        )
      }
    }
  }
}
