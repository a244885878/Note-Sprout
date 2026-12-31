import assert from 'node:assert/strict'
import { addSignal, expectedBandPeak } from './media.mjs'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export async function fakeInput(page) {
  // 只用内存中的单频信号。覆盖输入方法后才允许点击录人声，禁止测试连接设备。
  await page.evaluate(() => {
    const simulation = (globalThis.simulation = {
      calls: 0,
      mode: 'denied',
      contexts: [],
      tracks: [],
    })
    globalThis.navigator.mediaDevices.getUserMedia = async ({ video, audio }) => {
      simulation.calls++
      if (video || !audio) throw Error('不允许访问摄像头')
      if (simulation.mode === 'denied')
        throw new globalThis.DOMException('拒绝访问', 'NotAllowedError')
      const context = new globalThis.AudioContext({ sampleRate: 48000 })
      simulation.contexts.push(context)
      const signal = context.createOscillator()
      const level = context.createGain()
      level.gain.value = 0.065
      signal.frequency.value = 720
      const target = context.createMediaStreamDestination()
      signal.connect(level).connect(target)
      signal.start()
      await context.resume()
      simulation.tracks.push(target.stream.getAudioTracks()[0])
      if (simulation.mode === 'pending')
        await new Promise((resolve) => {
          simulation.ready = resolve
        })
      return target.stream
    }
  })
}
export async function microphone(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const voice = page.getByRole('checkbox', { name: '同时录人声' })
  const dialog = page.getByRole('dialog', { name: '录音与作品' })
  const status = () => page.evaluate(() => globalThis.simulation.tracks.map((t) => t.readyState))
  const mode = (value) =>
    page.evaluate((value) => {
      globalThis.simulation.mode = value
    }, value)
  const latest = () => page.evaluate(async () => (await globalThis.noteSprout.takes.list())[0])
  const finish = async () => {
    await button('录音与作品').waitFor()
    assert.ok((await status()).every((s) => s === 'ended'))
  }
  const begin = async () => {
    await click('录音与作品')
    assert.equal(await voice.isChecked(), false)
    await voice.check()
    await click('开始录音')
    await dialog.waitFor({ state: 'detached' })
    await button('停止录音').waitFor()
    assert.equal((await status()).at(-1), 'live')
    assert.match(await button('停止录音').innerText(), /人声/)
  }
  await addSignal(page)
  await fakeInput(page)
  await click('录音与作品')
  assert.equal(await voice.isChecked(), false)
  await voice.check()
  assert.equal(await page.evaluate(() => globalThis.simulation.calls), 0)
  await click('开始录音')
  await dialog.getByText(/麦克风不可用/).waitFor()
  assert.equal(await voice.isChecked(), false)
  assert.equal(await latest(), undefined)
  await click('开始录音')
  await dialog.waitFor({ state: 'detached' })
  await page.keyboard.press('q', { delay: 120 })
  await click('停止录音')
  await finish()
  assert.equal((await latest()).voiceRate, undefined)
  assert.equal(await page.evaluate(() => globalThis.simulation.calls), 1)

  await mode('pending')
  await click('录音与作品')
  await voice.check()
  await click('开始录音')
  await page.waitForFunction(() => !!globalThis.simulation.ready)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.evaluate(() => globalThis.simulation.ready())
  await page.waitForFunction(() => globalThis.simulation.tracks[0].readyState === 'ended')
  await finish()
  await mode('live')
  await begin()
  await click('播放示范')
  await wait(1220)
  await click('停止示范')
  await click('停止录音')
  await finish()
  const row = await latest()
  assert.ok(
    row.lead && row.band && row.voice && !row.missingMedia && row.voiceRate === 48000,
    JSON.stringify(row),
  )
  const stats = await page.evaluate(async (id) => {
    const { voice, lead, band } = await globalThis.noteSprout.takes.read(id, 0)
    let peak = 0,
      crosses = 0,
      a = 0,
      b = 0
    for (let i = 0; i < voice.length; i += 2) {
      peak = Math.max(peak, Math.abs(voice[i]))
      a = Math.max(a, Math.abs(lead[i]))
      b = Math.max(b, Math.abs(band[i]))
      if (i >= 12000 && i < 60000 && voice[i] < 0 && voice[i + 2] >= 0) crosses++
    }
    return [peak, crosses * 2, a, b]
  }, row.id)
  assert.ok(
    stats[0] > 0.03 &&
      stats[0] < 0.07 &&
      Math.abs(stats[1] - 720) < 5 &&
      stats[2] > 0 &&
      Math.abs(stats[3] - expectedBandPeak) < 0.001,
    JSON.stringify(stats),
  )
  await click('录音与作品')
  await click('单听人声')
  assert.equal(await button('单听人声').getAttribute('aria-pressed'), 'true')
  await click('播放录音')
  await wait(180)
  await dialog.getByRole('slider', { name: '人声回放音量' }).press('Home')
  await click('单听乐器')
  await click('单听伴奏')
  await click('暂停录音试听')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  for (const kind of ['ended', 'devicechange', 'blur']) {
    await begin()
    await wait(320)
    if (kind === 'blur')
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
    else
      await page.evaluate((kind) => {
        const target =
          kind === 'devicechange'
            ? globalThis.navigator.mediaDevices
            : globalThis.simulation.tracks.at(-1)
        target.dispatchEvent(new globalThis.Event(kind))
      }, kind)
    await finish()
    assert.equal((await latest()).reason, 'interrupted')
  }
  await page.evaluate(() => Promise.all(globalThis.simulation.contexts.map((c) => c.close())))
  assert.deepEqual(errors, [])
  console.log(
    '通过拒绝、取消授权等待、三轨采集与单听、停止、设备断开、切换和失焦。模拟人声频率',
    stats[1],
  )
}
