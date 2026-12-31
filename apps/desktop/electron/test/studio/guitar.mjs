import assert from 'node:assert/strict'
import { addSinging } from '../singing/singing.mjs'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function guitar(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '木吉他' })
  const read = () => app.evaluate(() => globalThis.guitarEvents.splice(0))
  const stats = () =>
    app.evaluate(({ app }) =>
      process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/main.js')('./audio.node')
        .status(),
    )
  const quiet = async () => {
    await sleep(180)
    const info = await stats()
    assert.equal(info.dropped, 0)
    assert.equal(info.voices, 0)
    assert.equal(info.muted, 1)
  }
  const strokes = async (expected) => {
    await sleep(65)
    const messages = await read()
    const notes = messages.filter((m) => m.type === 'strike').map((e) => e.note)
    assert.deepEqual(
      notes.map((n) => n.midi),
      expected,
    )
    assert.ok(notes.every((n) => n.tone === 'acoustic'))
    return { messages, notes }
  }
  const key = (letter) => page.keyboard.press(letter)
  await button('木吉他').waitFor()
  await app.evaluate(({ ipcMain }) => {
    globalThis.guitarEvents = []
    ipcMain.on('studio:command', (_, msg) => globalThis.guitarEvents.push(msg))
  })
  await click('木吉他')
  await dialog.waitFor()
  await button('和弦 C').waitFor()
  assert.ok(await button('6弦 制音').isDisabled())
  await key('1')
  await strokes([])
  await key('k')
  const c = [48, 52, 55, 60, 64]
  const { notes } = await strokes(c)
  for (const [i, n] of notes.entries())
    assert.equal(Math.round((n.at - notes[0].at) * 48000), i * 960)
  await key('s')
  assert.equal(await button('和弦 Dm').getAttribute('aria-pressed'), 'true')
  assert.equal((await strokes([])).messages.filter((m) => m.type === 'release').length, 0)
  await key('a')
  await key('i')
  const up = await strokes([...c].reverse())
  assert.equal(up.messages.filter((m) => m.type === 'release').length, 5)
  await click('切音')
  await quiet()
  await key('2')
  const first = await strokes([48])
  await key('2')
  const again = await strokes([48])
  assert.equal(again.messages.filter((e) => e.type === 'release').length, 1)
  assert.equal(again.messages.find((e) => e.type === 'release').id, first.notes[0].id)
  await click('1弦 E4')
  await strokes([64])
  await key('l')
  await quiet()
  const target = dialog.locator('.guitar-board')
  const r = await target.boundingBox()
  const x = r.x + r.width / 2
  await page.mouse.move(x, r.y + r.height * 0.23)
  await page.mouse.down()
  await page.mouse.move(x, r.y + r.height * 0.94, { steps: 2 })
  await page.mouse.up()
  await strokes(c)
  await dialog.getByRole('slider', { name: '扫弦间隔' }).press('End')
  await click('上扫')
  const slow = await strokes([...c].reverse())
  assert.equal(Math.round((slow.notes[4].at - slow.notes[0].at) * 1000), 180)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
  await quiet()
  await dialog.getByRole('combobox', { name: '吉他和弦' }).click()
  const option = page
    .locator('.ant-select-item-option-content')
    .getByText('F#m', { exact: true })
    .first()
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
    .first()
    .evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})))
    })
  await option.scrollIntoViewIfNeeded()
  await option.click()
  await dialog.locator('.ant-select').getByText('F#m', { exact: true }).waitFor()
  await dialog.locator('[role=combobox][aria-expanded=false]').waitFor()
  await key('k')
  await strokes([42, 49, 54, 57, 61, 66])
  await key('Escape')
  await dialog.waitFor({ state: 'detached' })
  await quiet()
  await read()
  await key('q')
  assert.equal((await read()).find((n) => n.type === 'strike')?.note.tone, 'piano')
  await quiet()
  await addSinging(page)
  for (const width of [760, 901, 1101, 1161, 1360, 1920]) {
    await page.setViewportSize({ width, height: Math.round(width * 0.7) })
    const gap = await page.evaluate(
      () =>
        globalThis.document.querySelector('.desktop-tools').getBoundingClientRect().left -
        globalThis.document.querySelector('header .controls').getBoundingClientRect().right,
    )
    assert.ok(gap > 0, '工具栏在 ' + width + ' 像素发生重叠')
  }
  await page.setViewportSize({ width: 760, height: 520 })
  await click('木吉他')
  await dialog.getByRole('combobox', { name: '吉他和弦' }).click()
  await page.getByText('本曲原调', { exact: true }).waitFor()
  await key('Escape')
  await click('下扫')
  await strokes(c)
  await key('Escape')
  await dialog.waitFor({ state: 'detached' })
  await quiet()
  assert.deepEqual(errors, [])
  console.log('通过六弦指法、键盘和滑动扫弦、切音、失焦、模式恢复和窄窗口。')
}
