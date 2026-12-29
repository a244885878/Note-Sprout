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
  const engine = openAudio(
    'offline',
    undefined,
    new Set([...probes.keys(), 'harp', 'marimba', 'organ']),
  )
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
    verifySteadyLine(engine)
    verifyCelloBody(engine)
    verifyRegisters(engine)
    assert.equal(engine.poll().dropped, 0)
    console.log('乐队示范持续音偏差（音分）', errors)
    for (const [tone, cents] of Object.entries(errors))
      assert.ok(Math.abs(cents) <= 5, tone + ' 持续音偏离目标 ' + cents + ' 音分')
  } finally {
    engine.close()
  }
}

// 测量相对目标频率的相位漂移。分开检查基频、二次泛音和两个声道。
function phaseDrift(pcm, hz, ch, end = 112, start = 26, radius = 960) {
  function angle(ms) {
    let re = 0,
      im = 0
    for (let i = -radius; i <= radius; i++) {
      const frame = ms * 48 + i
      const sample = pcm[frame * 2 + ch] * (1 + Math.cos((Math.PI * i) / radius))
      const phase = (2 * Math.PI * hz * frame) / 48000
      re += sample * Math.cos(phase)
      im -= sample * Math.sin(phase)
    }
    assert.ok(Math.hypot(re, im) > 1, '不能通过消掉基频来校音')
    return Math.atan2(im, re)
  }
  const shift = angle(end) - angle(start)
  return Math.atan2(Math.sin(shift), Math.cos(shift))
}

// 实际录音跨三个相邻琴键。分别测基音和第二谐波，避免仅仅把强泛音
// 拉回目标，却让基音跑得更远。低音用 80 毫秒窗，弓弦中音用 40 毫秒窗。
function verifyRegisters(engine) {
  let id = 900
  for (const [tone, first] of [
    ['violin', 58],
    ['cello', 39],
    ['organ', 38],
  ]) {
    const totals = [0, 0, 0, 0]
    let count = 0
    for (let midi = first; midi <= first + 2; midi++) {
      for (const entry of [0, 0.11]) {
        const note = {
          id: ++id,
          tone,
          midi,
          at: engine.poll().seconds,
          velocity: 68,
          manual: false,
          duration: 1.85,
          offset: 0,
          leadRms: 0.09,
          line: {
            entry,
            attack: entry ? 0.032 : 0.005,
            before: 0,
            after: 0.04,
            endDb: 0,
            motion: new Float32Array(50),
          },
        }
        assert.ok(engine.command({ type: 'strike', note }))
        const body = engine.render(48000)
        const loop = engine.render(48000)
        for (let start = 75; start < 725; start += 10) {
          count++
          for (const [i, pcm] of [body, loop].entries()) {
            if (tone === 'organ' && i === 0) continue
            for (const order of [1, 2]) {
              const hz = 440 * 2 ** ((midi - 69) / 12) * order
              const shift = phaseDrift(pcm, hz, 0, start + 40, start, midi < 45 ? 1920 : 960)
              totals[2 * i + order - 1] += Math.abs(
                1200 * Math.log2(1 + shift / (2 * Math.PI * hz * 0.04)),
              )
            }
          }
        }
      }
    }
    const limits =
      tone === 'violin' ? [9, 3, 8, 4] : tone === 'cello' ? [10, 6, 6, 5] : [0, 0, 5, 5]
    const means = totals.map((sum) => sum / count)
    assert.ok(
      means.every((mean, i) => mean <= limits[i]),
      tone + ' 琴身或循环段偏差 ' + means,
    )
  }
}

// 以同一颗音的零偏移曲线代表唱稳的元音。录音本身的揉弦仍应保留一些，
// 但不能与示范的揉弦一起把稳定段推离目标。按 40 ms 的相位差独立检查。
function verifySteadyLine(engine) {
  let id = 500
  for (const tone of ['violin', 'cello', 'flute']) {
    function drift(motion) {
      const note = {
        id: ++id,
        tone,
        midi: 69,
        velocity: 70,
        at: engine.poll().seconds,
        manual: false,
        duration: 1.84,
        offset: 0,
        leadRms: 0.08,
        line: { entry: 0.1, attack: 0.006, before: 0, after: 0.033, endDb: 0, motion },
      }
      assert.ok(engine.command({ type: 'strike', note }))
      function measure() {
        const pcm = engine.render(48000)
        let score = 0
        for (let start = 50; start < 510; start += 20) {
          const slip = phaseDrift(pcm, 440, 0, start + 40, start)
          score += (1200 * Math.log2(1 + slip / (2 * Math.PI * 440 * 0.04))) ** 2
        }
        return Math.sqrt(score / 23)
      }
      return { body: measure(), loop: measure() }
    }
    const raw = drift()
    const voiced = drift(new Float32Array(50))
    assert.ok(
      voiced.body > 0.3 && voiced.body < 0.88 * raw.body,
      tone + ' 稳定段包含过多原有摆动或丢失自然变化',
    )
    assert.ok(
      voiced.loop > 0.3 && voiced.loop < 0.8 * raw.loop,
      tone + ' 回环段没有收住重复的摆动或丢失自然变化',
    )
    assert.deepEqual(drift(), raw, '非人声曲线不应复用局部修正')
  }
}

// 同一大提琴采样移至三个相邻键。泛音强弱交替时，基音不应突然偏离。
function verifyCelloBody(engine) {
  let id = 800
  for (const midi of [57, 58, 59]) {
    for (const entry of [0, 0.1]) {
      const note = {
        id: ++id,
        tone: 'cello',
        midi,
        velocity: 68,
        at: engine.poll().seconds,
        manual: false,
        duration: 0.94,
        offset: 0,
        leadRms: 0.08,
        line: {
          entry,
          attack: 0.006,
          before: 0,
          after: 0.04,
          endDb: 0,
          motion: new Float32Array(50),
        },
      }
      assert.ok(engine.command({ type: 'strike', note }))
      const pcm = engine.render(48000)
      const hz = 440 * 2 ** ((midi - 69) / 12)
      let peak = 0
      for (let start = 310; start < 895; start += 5) {
        const drift = phaseDrift(pcm, hz, 0, start + 40, start)
        peak = Math.max(peak, Math.abs(1200 * Math.log2(1 + drift / (2 * Math.PI * hz * 0.04))))
      }
      assert.ok(peak < 25, '大提琴琴身音高突然偏离 ' + peak + ' 音分')
    }
  }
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
