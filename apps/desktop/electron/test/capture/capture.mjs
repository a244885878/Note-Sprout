import assert from 'node:assert/strict'
import { addSinging } from '../singing/singing.mjs'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 通过打包后的宿主直接检查回调分轨。任何原始数据都留在内存中，测试不申请麦克风。
export async function capture(page, app) {
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const start = async () => {
    const [muted, ok, repeat] = await app.evaluate(({ app }) => {
      const a = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')(
        './audio.node',
      )
      return [a.status().muted, a.beginCapture(), a.beginCapture()]
    })
    assert.deepEqual([muted, ok, repeat], [1, 1, 0])
    await wait(90)
  }
  const read = async (stop = false) => {
    const result = await app.evaluate(async ({ app }, stop) => {
      const a = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')(
        './audio.node',
      )
      if (stop && !a.endCapture()) throw Error('无法结束录音')
      let frames = 0,
        lead = 0,
        band = 0
      const events = []
      for (let attempt = 0; attempt < 100; attempt++) {
        const { state, samples, events: log, origin } = a.pullCapture()
        for (let i = 0; i < samples.length; i += 4) {
          lead = Math.max(lead, Math.abs(samples[i]), Math.abs(samples[i + 1]))
          band = Math.max(band, Math.abs(samples[i + 2]), Math.abs(samples[i + 3]))
        }
        frames += samples.length / 4
        for (let i = 0; i < log.length; i += 12) events.push(Array.from(log.subarray(i, i + 12)))
        if (!stop || state >= 3)
          return { origin, state, frames, lead, band, events, dropped: a.status().dropped }
        await new Promise((resolve) => setTimeout(resolve, 8))
      }
      throw Error('录音回调未结束')
    }, stop)
    assert.equal(result.state, stop ? 3 : 2)
    assert.equal(result.dropped, 0)
    assert.ok(result.origin > 0 && result.frames > 0)
    return result
  }

  await button('播放示范').waitFor()
  await start()
  await page.keyboard.down('q')
  await wait(90)
  await page.keyboard.down('Space')
  await page.keyboard.up('q')
  await wait(140)
  await page.keyboard.up('Space')
  await wait(240)
  const hand = await read()
  assert.ok(hand.lead > 0 && hand.band === 0)
  const log = hand.events.filter((e) => [0, 1, 3].includes(e[1]))
  assert.deepEqual(
    log.map((e) => e[1]),
    [0, 3, 1, 3],
  )
  assert.equal(log[0][2], log[2][2])
  assert.equal(log[0][5], 1)
  assert.ok(log[2][0] - log[0][0] > 1200)
  assert.ok(log[3][0] - log[2][0] > 2400)
  await wait(120)
  const pause = await read(true)
  assert.equal(pause.origin, hand.origin)
  assert.equal(pause.lead + pause.band, 0)
  await addSinging(page, [])
  await click('弹唱编配')
  await page
    .getByRole('dialog', { name: '弹唱编配' })
    .getByText(/合奏 ·/)
    .waitFor({ timeout: 12000 })
  await click('在演奏室启用')
  await page.getByRole('dialog').first().waitFor({ state: 'detached' })
  await start()
  await click('播放示范')
  await wait(660)
  const result = await read()
  assert.ok(result.origin > pause.origin + pause.frames)
  assert.ok(result.band > 0 && result.lead > 0)
  assert.ok(result.events.some((e) => e[1] === 0 && e[10] === 1))
  assert.ok(result.events.some((e) => e[1] === 0 && e[10] === 0))
  await click('暂停示范')
  await wait(350)
  await read()
  await wait(160)
  const stopped = await read(true)
  assert.equal(stopped.lead + stopped.band, 0)
  await click('停止示范')
  assert.deepEqual(errors, [])
  console.log(
    '通过实时分轨、按键与踏板帧、演奏间隙、重新录音和合奏检查',
    hand.frames,
    result.frames,
  )
}
