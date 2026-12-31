import assert from 'node:assert/strict'

export async function analysis(page, app) {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const stats = () =>
    app.evaluate(({ app }) => {
      const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
      return load('./audio.node').status()
    })
  await page.getByRole('button', { name: '播放示范' }).first().waitFor()
  const initial = await stats()
  assert.equal(initial.muted, 1)
  const cases = await page.evaluate(async () => {
    const api = globalThis.noteSprout
    const input = {
      pcm: Int16Array.from({ length: 22050 }, (_, i) =>
        Math.round(7000 * Math.sin((2 * Math.PI * i * 440) / 22050)),
      ),
      notes: new Int32Array([0, 160, 69, 66, 180, 340, 68, 60, 410, 620, 69, 61]),
      mode: 'performance',
    }
    const invalid = await api.review({ ...input, id: 1, mode: '__proto__' }).then(
      () => false,
      () => true,
    )
    const cancelled = api.review({ ...input, id: 2 })
    api.cancelReview(2)
    const obsolete = api.review({ ...input, id: 3 })
    const next = api.review({ ...input, id: 4 })
    api.cancelReview(3)
    const result = await next
    const pitch = await api.review({ ...input, id: 5, notes: new Int32Array(), mode: 'contour' })
    return [
      invalid,
      (await cancelled) === null,
      (await obsolete) === null,
      result instanceof Int32Array,
      result?.length,
      input.pcm.length,
      input.notes[3],
      pitch?.length,
      pitch?.[100],
    ]
  })
  assert.deepEqual(cases, [true, true, true, true, 12, 22050, 66, 200, 6900])
  // 合成的单键诊断信号。连续六分钟的输入只驻留内存，覆盖真实音高分析路径。
  await page.evaluate(() => {
    const pcm = new Int16Array(360 * 22050)
    for (let i = 0; i < 22050; i++)
      pcm[i] = Math.round(7000 * Math.sin((2 * Math.PI * i * 440) / 22050))
    for (let second = 1; second < 360; second++) pcm.copyWithin(second * 22050, 0, 22050)
    const notes = new Int32Array(4 * 1440)
    for (let i = 0; i < 1440; i++) notes.set([i * 250, i * 250 + 210, 69, 70], i * 4)
    globalThis.pendingReview = globalThis.noteSprout
      .review({ id: 6, mode: 'performance', notes, pcm })
      .then(
        (output) => output?.length ?? 0,
        () => -1,
      )
  })
  const times = []
  let count = initial.started
  for (let i = 0; i < 30; i++) {
    const start = performance.now()
    await page.keyboard.down('q')
    while ((await stats()).started === count)
      assert.ok(performance.now() - start < 1000, '后台复核期间未能起音')
    count++
    times.push(performance.now() - start)
    await page.keyboard.up('q')
    await new Promise((resolve) => setTimeout(resolve, 22))
  }
  assert.equal(await page.evaluate(() => globalThis.pendingReview), 5760)
  const final = await stats()
  assert.equal(final.muted, 1)
  assert.equal(final.started, initial.started + 30)
  assert.equal(final.dropped, 0)
  assert.equal(final.voices, 0)
  assert.equal(final.interrupted, 0)
  times.sort((a, b) => a - b)
  assert.deepEqual(errors, [])
  console.log(
    '通过：复核取消、替换和六分钟输入，后台按键到回调计数可见毫秒',
    [(times[14] + times[15]) / 2, times[28], times[29]].map((n) => n.toFixed(2)),
  )
}
