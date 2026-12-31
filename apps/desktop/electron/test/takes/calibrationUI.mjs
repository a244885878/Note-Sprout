import assert from 'node:assert/strict'
import { fakeInput } from '../capture/microphone.mjs'

export async function calibrationUI(page, app) {
  assert.ok(await app.evaluate(() => process.argv.includes('--background')))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const prompt = page.getByRole('dialog', { name: '录音校准' })
  const dialog = page.getByRole('dialog', { name: '录音与作品' })
  const list = () => page.evaluate(() => globalThis.noteSprout.takes.list())
  await fakeInput(page)
  await click('录音与作品')
  await dialog.getByRole('checkbox', { name: '同时录人声' }).check()
  await click('录音校准')
  assert.equal(await page.evaluate(() => globalThis.simulation.calls), 0)
  await click('开始校准')
  await prompt.getByText(/未能完成试录/).waitFor()
  await page.evaluate(() => {
    globalThis.simulation.mode = 'live'
  })
  await click('开始校准')
  await prompt.getByText(/正在试录/).waitFor()
  await click('停止校准')
  await prompt.waitFor({ state: 'detached' })
  assert.ok(
    await page.evaluate(() => globalThis.simulation.tracks.every((t) => t.readyState === 'ended')),
  )
  await click('录音校准')
  await click('开始校准')
  await prompt.getByText(/节拍不够清晰/).waitFor({ timeout: 12000 })
  assert.equal(await button('本次使用').count(), 0)
  assert.deepEqual(await list(), [])

  // 借助独立的内存媒体流模拟耳机到话筒之间的延迟。不连接扬声器、麦克风或系统音量。
  await app.evaluate(({ ipcMain }) => {
    globalThis.diagnostics = []
    ipcMain.on('studio:command', (_, cmd) => {
      if (cmd?.type === 'strike' && cmd.note.tone === 'hat')
        globalThis.diagnostics.push(cmd.note.at)
    })
  })
  await page.evaluate(async () => {
    const s = globalThis.simulation
    const data = await globalThis.noteSprout.preview({
      frames: 4096,
      notes: [{ tone: 'hat', midi: 69, velocity: 75, at: 0, duration: 0.06, offset: 0 }],
    })
    const ctx = (s.loop = new globalThis.AudioContext({ sampleRate: 48000 }))
    s.contexts.push(ctx)
    const target = (s.target = ctx.createMediaStreamDestination())
    const click = (s.click = ctx.createBuffer(1, 4096, 48000))
    for (let i = 0; i < 4096; i++) click.getChannelData(0)[i] = data[i * 2]
    const floor = ctx.createConstantSource()
    floor.offset.value = 0.000001
    floor.connect(target)
    floor.start()
    await ctx.resume()
    const old = globalThis.navigator.mediaDevices.getUserMedia
    globalThis.navigator.mediaDevices.getUserMedia = async (params) => {
      if (params.video || !params.audio) throw Error('仅限音频输入')
      globalThis.navigator.mediaDevices.getUserMedia = old
      s.calls++
      s.tracks.push(target.stream.getAudioTracks()[0])
      return target.stream
    }
  })
  await click('开始校准')
  await prompt.getByText(/正在试录/).waitFor()
  const times = await app.evaluate(() => globalThis.diagnostics)
  assert.equal(times.length, 6)
  await page.evaluate((events) => {
    const { loop, click, target } = globalThis.simulation
    const delta = loop.currentTime - globalThis.noteSprout.time()
    for (const t of events) {
      const src = loop.createBufferSource()
      src.buffer = click
      src.connect(target)
      src.start(t + delta + 0.075)
    }
  }, times)
  await button('本次使用').waitFor({ timeout: 11000 })
  const result = await prompt.getByRole('status').innerText()
  const delay = Number(/提前 (\d+) ms/.exec(result)?.[1])
  assert.ok(delay >= 54 && delay <= 150, result)
  assert.equal((await list()).length, 0)
  await click('本次使用')
  await prompt.waitFor({ state: 'detached' })
  assert.ok(
    await page.evaluate(() => globalThis.simulation.tracks.every((t) => t.readyState === 'ended')),
  )
  await click('开始录音')
  await dialog.waitFor({ state: 'detached' })
  await button('停止录音').waitFor()
  await page.waitForTimeout(680)
  await click('停止录音')
  await button('录音与作品').waitFor()
  assert.equal((await list())[0].mix.alignment.offsetMs, -delay)
  await page.evaluate(() => Promise.all(globalThis.simulation.contexts.map((c) => c.close())))
  assert.deepEqual(errors, [])
  console.log(
    '通过拒绝、取消、无效信号、隐藏静音输入、校准应用和资源释放，模拟回路延迟（毫秒）',
    delay,
  )
}
