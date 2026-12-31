import assert from 'node:assert/strict'

const rate = 48000
function power(out, start, end) {
  let energy = 0
  for (let i = start * 96; i < end * 96; i++) energy += out[i] ** 2
  return energy / ((end - start) * 96)
}

// 固定采样、速度和奏法，只改变乐句给出的强弱。区分尖峰一闪与整个字头的音量。
function checkDynamicRange(openAudio, tones, sustained) {
  const engine = openAudio('offline', undefined, new Set(tones))
  let id = 0
  try {
    for (const name of tones) {
      const tone = name === 'piano' ? 'normal' : name
      for (let midi = 38; midi <= 86; midi++) {
        for (const joined of [false, true]) {
          const shape = sustained
            ? {
                line: {
                  entry: joined ? 0.105 : 0,
                  attack: joined ? 0.025 : 0.005,
                  before: 0.008,
                  after: 0.05,
                  endDb: 0,
                },
              }
            : {
                contour: {
                  warmth: joined ? 0.55 : 0.06,
                  softness: joined ? 0.76 : 0.08,
                  before: 0.018,
                  after: 0.04,
                  support: 3,
                },
              }
          const play = (leadRms) => {
            const note = {
              id: ++id,
              at: engine.poll().seconds,
              tone,
              midi,
              manual: false,
              velocity: 72,
              duration: 0.31,
              offset: 0,
              leadRms,
              ...shape,
            }
            assert.ok(engine.command({ type: 'strike', note }))
            const out = engine.render(19200)
            assert.equal(engine.poll().voices, 0)
            return power(out, 10, 140)
          }
          if (sustained) {
            const mid = play(0.16) / play(0.1)
            const gap = 10 * Math.log10(mid) - 20 * Math.log10(1.6)
            assert.ok(Math.abs(gap) < 0.55, `${tone} ${midi} 连奏=${joined} 中强音偏差 ${gap} dB`)
          }
          const ratio = play(0.18) / play(0.055)
          const error = 10 * Math.log10(ratio) - 20 * Math.log10(0.18 / 0.055)
          assert.ok(Math.abs(error) < 2, `${tone} ${midi} 连奏=${joined} 强弱偏差 ${error} dB`)
        }
      }
    }
    assert.equal(engine.poll().dropped, 0)
    assert.ok(engine.poll().peak < 0.93)
  } finally {
    engine.close()
  }
}

// 归一化一阶差分功率，单纯减小音量不能通过。
function tilt(out) {
  let slope = 0
  for (let i = 96 * 12; i < 96 * 90; i++) slope += (out[i] - out[i - 2]) ** 2
  return slope / power(out, 12, 90)
}

// 检查实际打包的琴键。两条指令只改变演奏包络，不修改音高、落键位置或采样力度。
export function verifyContour(openAudio) {
  checkDynamicRange(openAudio, ['piano'], false)
  const engine = openAudio('offline')
  const contour = { softness: 0.95, before: 0.02, after: 0.032, support: 5 }
  const event = {
    id: 1,
    tone: 'normal',
    midi: 65,
    velocity: 70,
    offset: 0,
    duration: 0.75,
    at: 0,
    manual: false,
    leadRms: 0.08,
  }
  let id = 0
  const render = (change = {}, block = rate) => {
    const at = engine.poll().seconds
    const note = { ...event, ...change, at, id: ++id }
    assert.ok(engine.command({ type: 'strike', note }))
    const out = new Float32Array(rate * 2)
    for (let i = 0; i < rate; i += block) out.set(engine.render(Math.min(rate - i, block)), i * 2)
    assert.equal(engine.poll().voices, 0)
    return out
  }
  try {
    const plain = render()
    const shaped = render({ contour })
    const soft = power(shaped, 0, 42) / power(plain, 0, 42)
    const hold = power(shaped, 400, 600) / power(plain, 400, 600)
    assert.ok(soft > 0.4 && soft < 0.9, '贴键时琴头需要柔和，仍须有清晰起音')
    assert.ok(hold > 2 && hold < 18, '中高音延续时补偿过快的衰减')
    assert.ok(power(shaped, 400, 600) < power(shaped, 40, 120), '琴弦仍应自然衰减')
    assert.ok(power(shaped, 750, 765) > 0)
    assert.equal(power(shaped, 783, 900), 0, '不能拖进下一次击弦')
    assert.ok(power(plain, 790, 840) > 0)
    assert.deepEqual(shaped, render({ contour }, 137))
    const felt = { ...contour, warmth: 0.82 }
    const warm = render({ contour: felt })
    assert.ok(tilt(warm) < 0.81 * tilt(shaped), '同一采样档的软触键仍然像硬敲')
    const level = power(warm, 12, 90) / power(shaped, 12, 90)
    assert.ok(level > 0.78 && level < 1.25, '音色变化导致起音响度突变')
    assert.deepEqual(warm.slice(96 * 190), shaped.slice(96 * 190))
    assert.deepEqual(warm, render({ contour: felt }, 97))
    const resume = render({ contour: felt, offset: 0.04, duration: 0.71 })
    for (let i = 480; i < 96 * 125; i++)
      assert.ok(Math.abs(resume[i] - warm[i + 96 * 40]) < 0.00001)
    const damping = Float32Array.from({ length: 25 }, (_, i) => Math.min(8, Math.max(0, i - 7)))
    const released = { ...contour, damping }
    const held = render({ contour: released })
    assert.deepEqual(held.slice(0, 96 * 200), shaped.slice(0, 96 * 200))
    assert.deepEqual(held, render({ contour: released }, 131))
    const late = render({ contour: released, offset: 0.4, duration: 0.35 })
    for (let i = 480; i < 96 * 350; i++)
      assert.ok(Math.abs(late[i] - held[96 * 400 + i]) < 0.00001, '制音曲线续播不一致')
    const damped = 10 * Math.log10(power(shaped, 470, 590) / power(held, 470, 590))
    assert.ok(damped > 0.5 && damped <= 6.01, '实际制音必须扣除自然衰减且不能超过 6 dB')
    const rebound = damping.slice()
    rebound[17] = 6
    for (const invalid of [
      new Float32Array(24),
      new Float64Array(damping),
      damping.subarray(1),
      new Float32Array(26).subarray(1),
      damping.slice().fill(1, 0, 1),
      damping.slice().fill(8.1, 22),
      damping.slice().fill(NaN, 15, 16),
      rebound,
    ]) {
      const note = { ...event, id: ++id, contour: { ...contour, damping: invalid } }
      assert.equal(engine.command({ type: 'strike', note }), false)
    }
    const closed = { ...felt, breath: { seconds: 0.12, dropDb: 6 } }
    const quiet = render({ contour: closed })
    assert.deepEqual(quiet.slice(0, 96 * 630), warm.slice(0, 96 * 630))
    const loss = 10 * Math.log10(power(warm, 715, 750) / power(quiet, 715, 750))
    assert.ok(Math.abs(loss - 6) < 0.05, '同键换字没有按实测气口收住字尾')
    assert.deepEqual(quiet, render({ contour: closed }, 113))
    const lifted = render({ contour: closed, offset: 0.67, duration: 0.08 })
    for (let i = 480; i < 96 * 110; i++)
      assert.ok(Math.abs(lifted[i] - quiet[i + 96 * 670]) < 0.00001)
    const jump = render({ contour, offset: 0.3, duration: 0.45 }, 213)
    for (let i = 480; i < jump.length - 0.6 * rate; i++)
      assert.ok(Math.abs(jump[i] - shaped[i + 0.6 * rate]) < 0.000005)
    for (const change of [
      { manual: true },
      { leadRms: undefined },
      { tone: 'violin' },
      { tail: 0.25 },
      { contour: null },
      { contour: { ...contour, softness: NaN } },
      { contour: { ...contour, warmth: NaN } },
      { contour: { ...contour, breath: null } },
      { contour: { ...contour, breath: { seconds: 0.45, dropDb: 7 } } },
      { contour: { ...contour, breath: { seconds: 0.06, dropDb: -1 } } },
      { contour: { ...contour, warmth: 1.1 } },
      { contour: { ...contour, before: 0.12 } },
      { contour: { ...contour, support: 20 } },
    ]) {
      const note = { ...event, id: ++id, contour, ...change }
      assert.equal(engine.command({ type: 'strike', note }), false)
    }
    // 变速重排后尾长跟随新终点。尾音最后几毫秒取消，不得越过零点反弹。
    const start = engine.poll().seconds
    const retimed = { ...event, id: ++id, at: start, contour }
    assert.ok(engine.command({ type: 'strike', note: retimed }))
    engine.render(12000)
    assert.ok(engine.command({ type: 'retime', id, end: start + 0.4 }))
    const beforeEnd = engine.render(8640)
    assert.ok(power(beforeEnd, 150, 165) > 0)
    assert.ok(engine.command({ type: 'release', id }))
    const closing = engine.render(2400)
    assert.equal(power(closing, 2, 50), 0)
    assert.equal(engine.poll().voices, 0)
    assert.equal(engine.poll().dropped, 0)
    console.log('通过钢琴换指、长音衰减、分块一致、定位及包络边界', { soft, hold })
  } finally {
    engine.close()
  }
}

// 同一个键用两档力度、三种连奏切入位置，与独立起音分别比较。
// 分乐器检查，避免多个采样分区的轻重偏差互相抵消。
function checkEntries(tones, render) {
  for (const tone of tones) {
    const differences = []
    for (const midi of [48, 53, 57, 60, 63, 67, 71, 74, 78, 82]) {
      for (const leadRms of [0.08, 0.14]) {
        const test = (entry, attack) => {
          const line = { entry, attack, before: 0, after: 0.04, endDb: 0 }
          const pcm = render(tone, { midi, velocity: 68, leadRms, line })
          return 10 * Math.log10(power(pcm, 10, 140))
        }
        const single = test(0, 0.005)
        for (const joined of [test(0.08, 0.032), test(0.105, 0.032), test(0.122, 0.019)]) {
          const delta = Math.abs(single - joined)
          assert.ok(delta < 1.25, `${tone} ${midi} 同力度接音落差 ${delta} dB`)
          differences.push(delta)
        }
      }
    }
    const mean = differences.reduce((a, b) => a + b, 0) / differences.length
    assert.ok(mean < 0.55, tone + ' 独立起音与连奏平均落差过大')
  }
}

// 恒定力度时只看稳定段，包含移调和多次循环。相隔 80 ms 的两个 40 ms 窗口
// 足以分辨气息波动与单个波峰，不能把偶发的音量低谷藏在平均值中。
function checkSustain(tones, render) {
  for (const tone of tones) {
    for (let midi = 36; midi <= 88; midi++) {
      for (const entry of [0, 0.11]) {
        const line = { entry, attack: entry ? 0.032 : 0.005, before: 0, after: 0.04, endDb: 0 }
        const pcm = render(tone, { midi, velocity: 68, duration: 1.9, leadRms: 0.1, line })
        const levels = []
        for (let t = 300; t <= 1820; t += 20) {
          const db = 10 * Math.log10(power(pcm, t, t + 40))
          if (levels.length >= 4) {
            const jump = Math.abs(db - levels.at(-4))
            assert.ok(jump < 4, `${tone} ${midi} 切入 ${entry} 秒，${t} ms 前后相差 ${jump} dB`)
          }
          levels.push(db)
        }
      }
    }
  }
}

// 分别渲染相邻两颗音，避免仅看混合响度时把拖着的旧音当成已经奏响的新音。
export function verifyHandover(openAudio) {
  const tones = [
    'violin',
    'cello',
    'erhu',
    'flute',
    'dizi',
    'clarinet',
    'saxophone',
    'horn',
    'trumpet',
    'trombone',
    'organ',
  ]
  checkDynamicRange(openAudio, tones, true)
  const engine = openAudio('offline', undefined, new Set(tones))
  let id = 0
  const line = { entry: 0.12, attack: 0.032, before: 0, after: 0.032, endDb: -2.5 }
  const render = (tone, change = {}, block = rate) => {
    const note = {
      tone,
      midi: 64,
      velocity: 72,
      manual: false,
      id: ++id,
      at: engine.poll().seconds,
      duration: 0.4,
      offset: 0,
      leadRms: 0.085,
      ...change,
    }
    assert.ok(engine.command({ type: 'strike', note }))
    const frames = Math.ceil(note.duration + 0.05) * rate
    const out = new Float32Array(frames * 2)
    for (let i = 0; i < frames; i += block)
      out.set(engine.render(Math.min(frames - i, block)), i * 2)
    assert.equal(engine.poll().voices, 0)
    return out
  }
  try {
    for (const tone of tones) {
      const plain = render(tone)
      const end = render(tone, { line: { ...line, entry: 0, attack: 0.005 } })
      const start = render(tone, { line })
      assert.ok(power(plain, 440, 480) > 0)
      assert.ok(power(end, 400, 417) > 0)
      assert.equal(power(end, 433, 480), 0, tone + ' 旧音拖进下一音')
      assert.ok(power(start, 32, 68) > 0.00004, tone + ' 换音过轻')
      assert.ok(power(start, 0, 5) < power(start, 22, 47), tone + ' 接入突跳')
      assert.deepEqual(start, render(tone, { line }, 163))
      const resumed = render(tone, { line, offset: 0.15, duration: 0.25 })
      for (let i = 300; i < 43000; i++) assert.ok(Math.abs(resumed[i] - start[i + 14400]) < 0.00001)
    }
    // 慢起音分区即使轻奏也要有清楚的琴身；最强的句尾渐强仍须留有余量。
    assert.ok(engine.command({ type: 'gain', value: 1 }))
    engine.render(4800)
    checkEntries(tones, render)
    checkSustain(tones, render)
    const loop = { ...line, endDb: 0 }
    for (const tone of ['horn', 'cello', 'flute']) {
      const note = { line: loop, midi: 74, duration: 1.9 }
      const full = render(tone, note)
      const late = render(tone, { ...note, offset: 1.35, duration: 0.55 }, 273)
      for (let i = 480; i < 96 * 550; i++)
        assert.ok(Math.abs(late[i] - full[i + 96 * 1350]) < 0.00002, tone + ' 循环段续播错位')
    }
    for (const midi of [49, 57, 67, 73]) {
      const quiet = render('cello', { midi, velocity: 25, leadRms: 0.13, line: loop })
      const difference = 10 * Math.log10(power(quiet, 10, 140) / 0.13 ** 2)
      assert.ok(difference > -5, '大提琴弱起不能被慢弓采样压低超过 5 dB')
      const soft = render('cello', {
        midi,
        velocity: 25,
        duration: 0.6,
        leadRms: 0.118,
        line: { ...line, entry: 0.11, endDb: -1 },
      })
      assert.ok(10 * Math.log10(power(soft, 0, 200)) > -23, '大提琴轻触被压得过低')
      const strong = render('cello', {
        midi,
        velocity: 118,
        duration: 0.94,
        leadRms: 0.18,
        line: { ...line, endDb: 1.5 },
      })
      assert.ok(
        strong.every((x) => Math.abs(x) < 0.9),
        '大提琴渐强缺少峰值余量',
      )
    }
    // 一条独立测试音的曲线。校音、循环、跳转和分块都应沿同一采样相位继续。
    const motion = Float32Array.from({ length: 50 }, (_, i) =>
      i % 2
        ? -5 * Math.min(1, Math.floor(i / 2) / 12)
        : -50 * Math.max(0, 1 - Math.floor(i / 2) / 8),
    )
    // 管风琴表情踏板只管强弱。同一条录音的相位、频率和过零点都不能移动。
    const swell = motion.map((value, i) => (i % 2 ? value : 0))
    const fixedOrgan = render('organ', { line })
    const breathing = render('organ', { line: { ...line, motion: swell } })
    const change = 10 * Math.log10(power(breathing, 220, 340) / power(fixedOrgan, 220, 340))
    assert.ok(Math.abs(change + 5) < 0.01, '管风琴没有按踏板控制稳定段')
    for (let i = 0; i < 96 * 400; i++)
      assert.ok(breathing[i] * fixedOrgan[i] >= 0, '管风琴踏板不应改变音高')
    const pitched = swell.slice()
    pitched[48] = 0.01
    const bowed = { ...line, motion }
    for (const tone of ['violin', 'cello', 'flute', 'erhu']) {
      const fixed = render(tone, { line })
      const phrase = render(tone, { line: bowed })
      const quiet = render(tone, { line: { ...bowed, breath: { seconds: 0.11, dropDb: 6 } } })
      assert.deepEqual(quiet.slice(0, 96 * 288), phrase.slice(0, 96 * 288))
      const loss = 10 * Math.log10(power(phrase, 380, 400) / power(quiet, 380, 400))
      assert.ok(Math.abs(loss - 6) < 0.05, tone + ' 收声时没有保留原弓弦曲线')
      const body = power(phrase, 225, 340) / power(fixed, 225, 340)
      assert.ok(body < 0.48 && body > 0.18, tone + ' 未按曲线收声')
      assert.deepEqual(phrase, render(tone, { line: bowed }, 173))
      const seek = render(tone, { line: bowed, offset: 0.05, duration: 0.35 })
      for (let i = 340; i < 35500; i++)
        assert.ok(Math.abs(seek[i] - phrase[i + 4800]) < 1e-5, tone + ' 滑音中续播相位不一致')
    }
    // 延长正在收声的长音，变速发生的第一帧仍须接续原来的强弱，而非跳回较响的音头。
    const ref = render('violin', { line: bowed })
    const at = engine.poll().seconds
    assert.ok(
      engine.command({
        type: 'strike',
        note: {
          id: ++id,
          tone: 'violin',
          midi: 64,
          velocity: 72,
          manual: false,
          at,
          duration: 0.4,
          offset: 0,
          leadRms: 0.085,
          line: bowed,
        },
      }),
    )
    engine.render(14400)
    assert.ok(engine.command({ type: 'retime', id, end: at + 0.8 }))
    const changed = engine.render(36000)
    assert.ok(Math.abs(changed[0] - ref[28800]) < 0.00001, '变速导致音量突跳')
    assert.equal(engine.poll().voices, 0)
    for (const change of [
      { manual: true },
      { tone: 'piano' },
      { tone: 'acoustic' },
      { leadRms: undefined },
      { line: null },
      { line: { ...line, attack: 0 } },
      { line: { ...line, breath: { seconds: NaN, dropDb: 1 } } },
      { line: { ...line, breath: { seconds: 0.06, dropDb: 10 } } },
      { line: { ...line, breath: { seconds: 0.06 } } },
      { line: { ...line, entry: 0.5 } },
      { line: { ...line, endDb: 3 } },
      { line: { ...line, motion: new Float32Array(48) } },
      { line: { ...line, motion: new Float64Array(50) } },
      { line: { ...line, motion: new Float32Array(50).fill(NaN) } },
      { line: { ...line, motion: new Float32Array(50).fill(75, 0, 1) } },
      { line: { ...line, motion: new Float32Array(50).fill(-12, 1, 2) } },
      { line: { ...line, motion: new Float32Array(51).subarray(1) } },
      { tone: 'organ', line: bowed },
      { tone: 'organ', line: { ...line, motion: pitched } },
    ]) {
      const note = {
        tone: 'violin',
        midi: 64,
        id: ++id,
        at: 0,
        velocity: 70,
        manual: false,
        duration: 0.3,
        offset: 0,
        leadRms: 0.08,
        line,
        ...change,
      }
      assert.equal(engine.command({ type: 'strike', note }), false)
    }
    assert.equal(engine.poll().dropped, 0)
    console.log('通过弓弦和管乐换音、续播、声部隔离与参数边界', tones.length)
  } finally {
    engine.close()
  }
}

// 长音的余响必须还能听见，也不能重新触槌。原声对照按原采样和簧片时限结束。
function checkResonance(engine, tone, id) {
  const contour = { softness: 0.3, before: 0.02, after: 0.06, support: 2 }
  function render(midi, offset = 0, shape = contour, block = rate) {
    const note = {
      id: ++id,
      at: engine.poll().seconds,
      tone,
      midi,
      velocity: 68,
      manual: false,
      duration: 2.7 - offset,
      offset,
      leadRms: 0.1,
      ...(shape && { contour: shape }),
    }
    const count = engine.poll().started
    assert.ok(engine.command({ type: 'strike', note }))
    const out = new Float32Array(6 * rate)
    for (let i = 0; i < 3 * rate; i += block)
      out.set(engine.render(Math.min(3 * rate - i, block)), i * 2)
    assert.equal(engine.poll().started, count + 1)
    assert.equal(engine.poll().voices, 0)
    return out
  }
  for (const midi of [48, 60, 66, 72, 78, 84]) {
    const held = render(midi)
    const early = power(held, 40, 140)
    const late = power(held, 2450, 2600)
    assert.ok(late > early * 0.0001 && late < early * 0.65, tone + ' 长音应留下衰减的余振 ' + midi)
    assert.equal(power(held, 2760, 3000), 0)
    if (midi !== 66) continue
    const plain = render(midi, 0, null)
    assert.equal(power(plain, 2500, 2700), 0)
    assert.deepEqual(held, render(midi, 0, contour, 187))
    const resumed = render(midi, 1.5)
    for (let k = 480; k < 1200 * 96; k++)
      assert.ok(Math.abs(resumed[k] - held[k + 1500 * 96]) < 0.00002, tone + ' 余振续播不一致')

    // 变速延长后跨过原录音末端，再将剩余时长缩短。不能重新起音或跳过制音。
    const at = engine.poll().seconds
    const note = {
      id: ++id,
      at,
      midi,
      tone,
      duration: 0.7,
      offset: 0,
      velocity: 68,
      manual: false,
      leadRms: 0.1,
      contour,
    }
    assert.ok(engine.command({ type: 'strike', note }))
    engine.render(rate / 2)
    assert.ok(engine.command({ type: 'retime', id, end: at + 4 }))
    engine.render(rate)
    engine.render(rate)
    assert.ok(engine.command({ type: 'retime', id, end: at + 2.6 }))
    const final = engine.render(rate)
    assert.ok(power(final, 0, 60) > 0)
    assert.equal(power(final, 161, 990), 0)
    assert.equal(engine.poll().voices, 0)
  }
  return id
}

export function verifyDecay(openAudio) {
  const tones = [
    'acoustic',
    'box',
    'guzheng',
    'electric',
    'bass',
    'harp',
    'marimba',
    'vibraphone',
    'epiano',
  ]
  checkDynamicRange(openAudio, tones, false)
  const engine = openAudio('offline', undefined, new Set(tones))
  const contour = { softness: 0.36, before: 0.02, after: 0.04, support: 4 }
  let id = 0
  try {
    for (const tone of tones) {
      if (tone === 'box' || tone === 'marimba') id = checkResonance(engine, tone, id)
      const render = (change = {}, block = rate) => {
        const at = engine.poll().seconds
        const note = {
          id: ++id,
          at,
          tone,
          midi: 62,
          velocity: 65,
          manual: false,
          duration: 0.74,
          offset: 0,
          leadRms: 0.11,
          ...change,
        }
        assert.ok(engine.command({ type: 'strike', note }))
        const out = new Float32Array(rate * 2)
        for (let i = 0; i < rate; i += block)
          out.set(engine.render(Math.min(rate - i, block)), i * 2)
        if (engine.poll().voices) {
          engine.render(48000)
          engine.render(24000)
        }
        assert.equal(engine.poll().voices, 0)
        return out
      }
      const plain = render()
      const shaped = render({ contour })
      if (['electric', 'epiano', 'bass'].includes(tone)) {
        const soft = render({ contour: { ...contour, warmth: 0.85 } })
        const drop = 10 * Math.log10(tilt(shaped) / tilt(soft))
        assert.ok(drop > 0.55, tone + ' 柔触的高频变化过小')
        const ratio = power(soft, 12, 90) / power(shaped, 12, 90)
        assert.ok(ratio > 0.95 && ratio < 1.05, tone + ' 改变触弦音色时力度漂移')
        assert.deepEqual(shaped.slice(96 * 200), soft.slice(96 * 200))
      }
      assert.ok(power(shaped, 0, 55) > 0.5 * power(plain, 0, 55), tone + ' 原始起音过弱')
      if (tone === 'box') {
        assert.ok(power(shaped, 0, 8) < power(plain, 0, 8), '保留簧片最初的轻触')
        const early = power(shaped, 20, 35) / power(plain, 20, 35)
        assert.ok(early > 1.1 && early < 1.9, '慢起的簧片应在余响离开前接住新音')
        assert.ok(power(shaped, 65, 78) < power(plain, 65, 78), '补偿不能延伸到稳定段')
      } else assert.ok(power(shaped, 0, 55) < power(plain, 0, 55), tone + ' 连句没有调整起音')
      assert.ok(power(shaped, 440, 620) >= 0.99 * power(plain, 440, 620), tone + ' 长音过早消失')
      if (['box', 'acoustic', 'guzheng', 'harp', 'marimba'].includes(tone)) {
        assert.ok(power(shaped, 440, 620) < power(shaped, 40, 180), tone + ' 衰减逆转')
        assert.ok(power(shaped, 360, 560) > 1.5 * power(plain, 360, 560), tone + ' 尾声被伴奏掩蔽')
      }
      if (tone === 'marimba') {
        const finger = { ...contour, support: 6 }
        const dry = render({ midi: 66, contour: { ...contour, support: 0 } })
        const connected = render({ midi: 66, contour: finger })
        assert.deepEqual(dry.slice(0, 96 * 96), connected.slice(0, 96 * 96))
        const tail = power(connected, 590, 660)
        const lift = 10 * Math.log10(tail / power(dry, 590, 660))
        assert.ok(lift > 4 && lift <= 6.01, '木片快速衰减后要留住连唱，仍须受支撑上限约束')
        assert.ok(tail < 0.55 * power(connected, 30, 120), '不能把木片衰减拉平')
        const resume = render({ midi: 66, contour: finger, offset: 0.55, duration: 0.19 })
        for (let i = 480; i < 96 * 215; i++)
          assert.ok(Math.abs(resume[i] - connected[96 * 550 + i]) < 0.00001)
      }
      assert.equal(power(shaped, 781, 1000), 0)
      assert.deepEqual(shaped, render({ contour }, 157))
      if (tone === 'acoustic') {
        const release = {
          ...contour,
          warmth: 0.8,
          breath: { seconds: 0.12, dropDb: 5 },
        }
        for (const midi of [43, 55, 62, 74]) {
          const whole = render({ midi, contour: release })
          for (const ms of [35, 157, 660]) {
            const offset = ms / 1000
            const resume = render({ midi, contour: release, offset, duration: 0.74 - offset }, 431)
            let error = 0
            // 略过防爆音的淡入，核对柔触、琴箱余响和句尾换气。
            for (let i = 2 * 160; i < whole.length - ms * 96; i++)
              error = Math.max(error, Math.abs(resume[i] - whole[ms * 96 + i]))
            assert.ok(error < 0.000025, `木吉他 ${midi} 续播 ${ms} ms 后共鸣偏差 ${error}`)
          }
        }
      }
      if (tone === 'box') {
        assert.ok(power(plain, 805, 885) > 0, '普通八音盒保留自然余响')
        const at = engine.poll().seconds
        const note = {
          at,
          id: ++id,
          tone,
          midi: 62,
          velocity: 70,
          manual: false,
          duration: 0.7,
          offset: 0,
          leadRms: 0.1,
          contour,
        }
        assert.ok(engine.command({ type: 'strike', note }))
        engine.render(4800)
        assert.ok(engine.command({ type: 'retime', id, end: at + 0.24 }))
        const rest = engine.render(24000)
        assert.ok(power(rest, 105, 140) > 0)
        assert.equal(power(rest, 181, 490), 0)
      }
    }
    assert.equal(engine.poll().dropped, 0)
    console.log('通过拨弦与敲击起音、自然衰减、连续渲染和变速制音', tones.length)
  } finally {
    engine.close()
  }
}
