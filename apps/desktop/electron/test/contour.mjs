import assert from 'node:assert/strict'

const rate = 48000
function power(out, start, end) {
  let energy = 0
  for (let i = start * 96; i < end * 96; i++) energy += out[i] ** 2
  return energy / ((end - start) * 96)
}

// 检查实际打包的琴键。两条指令只改变演奏包络，不修改音高、落键位置或采样力度。
export function verifyContour(openAudio) {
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
