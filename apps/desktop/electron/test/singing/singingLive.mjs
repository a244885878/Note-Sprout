import assert from 'node:assert/strict'
import { addSinging } from './singing.mjs'
import { library } from '../vocals/vocals.mjs'

const sleep = (ms) => new Promise((f) => setTimeout(f, ms))
const isAux = (n) => ['epiano', 'bass', 'hat', 'kick', 'snare'].includes(n.tone)

export async function singingLive(page, app, files) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '弹唱编配' })
  const open = async () => {
    await click('弹唱编配')
    await dialog.getByText(/合奏 ·/).waitFor({ timeout: 11000 })
  }
  const change = async (label) => {
    await click(label)
    await dialog.waitFor({ state: 'detached' })
  }
  const level = (name) => dialog.getByRole('slider', { name: name + '音量' })
  await addSinging(page, files)
  const before = await library(page)
  await app.evaluate(({ ipcMain }) => {
    globalThis.mixLog = []
    ipcMain.on('studio:command', (_, c) => {
      if (c.type === 'strike') globalThis.mixLog.push(c.note)
      if (c.type === 'backing') globalThis.mixLog.push({ tone: 'wav' })
    })
  })
  const read = () => app.evaluate(() => globalThis.mixLog.splice(0))
  const stats = () =>
    app.evaluate(({ app }) =>
      process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/main.js')('./audio.node')
        .status(),
    )
  const quiet = async () => {
    await sleep(400)
    const stat = await stats()
    assert.equal(stat.voices, 0)
    assert.equal(stat.dropped, 0)
    assert.equal(stat.muted, 1)
  }
  await open()
  for (const p of ['和弦', '低音', '节奏']) await level(p).press('Home')
  assert.ok(await button('在演奏室启用').isDisabled())
  await level('低音').press('End')
  await change('在演奏室启用')
  assert.equal(await button('弹唱编配').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await read(), [])
  await click('播放示范')
  await sleep(files.length ? 2000 : 680)
  await click('暂停示范')
  await quiet()
  const first = await read()
  assert.ok(first.some((n) => n.tone === 'bass'))
  assert.ok(!first.some((n) => n.tone === 'wav'))
  assert.ok(first.filter(isAux).every((n) => n.tone === 'bass'))
  await click('继续示范')
  await click('速度 1 倍')
  await page.getByText('半速', { exact: true }).first().click()
  await button('速度 0.5 倍').waitFor()
  await sleep(480)
  await click('速度 0.5 倍')
  await page.getByText('原速', { exact: true }).first().click()
  await click('停止示范')
  await quiet()
  await open()
  assert.equal(await level('低音').getAttribute('aria-valuenow'), '100')
  await click('重置音量')
  await change('更新弹唱编配')
  await read()
  if (!files.length) {
    await click('升半音')
    await click('播放示范')
    await sleep(250)
    await click('停止示范')
    const changed = await read()
    assert.equal(changed.find((n) => n.tone === 'bass')?.midi, 37)
    assert.equal(changed.find((n) => n.tone === 'kick')?.midi, 69)
    assert.deepEqual(
      changed
        .filter((n) => n.tone === 'epiano')
        .slice(0, 3)
        .map((n) => n.midi),
      [61, 65, 68],
    )
    await click('恢复原调')
    await click('跟谱练习')
    await page.locator('[data-midi="60"][aria-current="step"]').waitFor()
    await page.keyboard.press('w', { delay: 90 })
    await sleep(340)
    assert.equal((await read()).filter(isAux).length, 0)
    await page.keyboard.press('q', { delay: 300 })
    const answer = await read()
    assert.ok(answer.some((n) => n.tone === 'bass'))
    assert.ok(answer.some((n) => n.manual && n.midi === 60))
    await sleep(850)
    assert.equal((await read()).length, 0)
    await click('结束练习')
    await quiet()
  }
  await click('正式演奏')
  await sleep(950)
  assert.deepEqual(await read(), [])
  await sleep(files.length ? 2700 : 1700)
  const played = await read()
  for (const tone of ['kick', 'bass', 'epiano'])
    assert.ok(
      played.some((n) => n.tone === tone),
      '缺少' + tone,
    )
  assert.ok(played.every(isAux), '正式演奏不代弹或叠加录音')
  await page.keyboard.press('q', { delay: 120 })
  assert.equal((await read()).filter((n) => n.manual).length, 1)
  await click('结束演奏')
  await quiet()
  await open()
  await change('关闭辅助声部')
  assert.equal(await button('弹唱编配').getAttribute('aria-pressed'), 'false')
  await read()
  await click('播放示范')
  await sleep(files.length ? 2200 : 430)
  await click('停止示范')
  assert.ok((await read()).every((n) => !isAux(n) && n.tone !== 'wav'))
  await quiet()
  assert.deepEqual(await library(page), before)
  assert.deepEqual(errors, [])
  console.log(
    '通过弹唱辅助声部启用、变速、分轨静音、正式演奏不代弹与恢复。',
    files.length ? '本机曲谱' : '含移调和错键等待',
  )
}
