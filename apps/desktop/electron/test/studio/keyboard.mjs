import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

export function keysTest(page, app) {
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const panel = page.getByRole('dialog', { name: '键盘映射' })
  const opened = async () => {
    await click('键盘映射')
    await panel.locator('kbd').first().waitFor()
  }
  const closed = async () => {
    await panel.waitFor({ state: 'detached' })
    await page.evaluate(() => globalThis.document.activeElement?.blur())
  }
  const stats = () =>
    app.evaluate(({ app }) =>
      process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/main.js')('./audio.node')
        .status(),
    )
  const active = async (...expected) => {
    const result = await page
      .locator('[data-midi][aria-pressed="true"]')
      .evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.midi)).sort((a, b) => a - b))
    assert.deepEqual(result, expected)
  }
  const note = (midi, label) =>
    page.locator('[data-midi="' + midi + '"]' + (label ? '[aria-label$="· ' + label + '"]' : ''))
  const cue = (midi, label) =>
    note(midi, label).and(page.locator('[aria-current="step"]')).waitFor()
  const { keyboard: keys } = page
  const attack = async (key, midi) => {
    await keys.down(key)
    await note(midi).and(page.locator('[aria-pressed="true"]')).waitFor()
  }
  const tap = async (key, midi) => {
    await attack(key, midi)
    await keys.up(key)
    await active()
  }
  const silent = async () => {
    await wait(270)
    const state = await stats()
    assert.equal(state.muted, 1)
    assert.equal(state.voices, 0)
  }
  return {
    button,
    click,
    panel,
    opened,
    closed,
    stats,
    active,
    note,
    cue,
    keys,
    attack,
    tap,
    silent,
  }
}

export async function keyboard(page, app) {
  const {
    button,
    click,
    panel,
    opened,
    closed,
    stats,
    active,
    note,
    cue,
    keys,
    attack,
    tap,
    silent,
  } = keysTest(page, app)
  const easy = () => panel.getByText('简易 · 4 排', { exact: true }).click()
  const shiftPreview = panel.getByRole('switch', { name: '预览 Shift 黑键' })
  const held = panel.locator('kbd[data-held=true]')
  const preference = 'notesprout.desktop.keyboard'
  await button('键盘映射').waitFor()
  assert.equal((await stats()).muted, 1)
  await note(60, 'Q').waitFor()
  for (const [chord, pitches] of [
    [
      ['q', '3', 't'],
      [60, 63, 67],
    ],
    [
      ['5', '7', '9'],
      [66, 70, 73],
    ],
  ]) {
    for (const key of chord) await keys.down(key)
    await active(...pitches)
    for (let i = 0; i < chord.length; i++) {
      await keys.up(chord[i])
      await active(...pitches.slice(i + 1))
    }
  }
  await silent()
  const count = (await stats()).started
  await opened()
  assert.equal(await panel.locator('kbd').count(), 36)
  const fits = async () =>
    assert.ok(
      await panel.locator('.ant-modal-body').evaluate((el) => el.scrollWidth === el.clientWidth),
      '预览不应横向滚动',
    )
  await fits()
  for (const key of ['q', '3', 't']) await keys.down(key)
  await panel.getByText('收到 3 键').waitFor()
  assert.equal(await held.count(), 3)
  for (const key of ['t', '3', 'q']) await keys.up(key)
  await active()
  await easy()
  await shiftPreview.click()
  await panel.locator('kbd[data-code="KeyA"][data-kind=black]').waitFor()
  await keys.down('a')
  assert.deepEqual(await held.locator('b').allTextContents(), ['⇧A'])
  await keys.up('a')
  await click('取消')
  await closed()
  await note(60, 'Q').waitFor()
  await opened()
  await easy()
  await keys.press('Escape')
  await closed()
  assert.equal(await page.evaluate((k) => globalThis.localStorage.getItem(k), preference), null)
  assert.equal((await stats()).started, count)
  console.log('通过专业和弦逐键释放、无声按键检测、Shift 预览、取消和 Esc')
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(760, 496),
  )
  await opened()
  await easy()
  await fits()
  await page.evaluate((k) => {
    const storage = globalThis.Storage.prototype
    const original = storage.setItem
    storage.setItem = function (key, value) {
      if (key === k) {
        storage.setItem = original
        throw Error('本次写入失败')
      }
      return original.call(this, key, value)
    }
  }, preference)
  await click('保存布局')
  await panel.getByRole('alert').waitFor()
  await note(60, 'Q').waitFor()
  await click('保存布局')
  await closed()
  await note(60, 'A').waitFor()
  await page.reload()
  await button('键盘映射').waitFor()
  await note(60, 'A').waitFor()
  await note(61, '⇧A').waitFor()
  await click('弹奏说明')
  await page.getByText('简易指法', { exact: true }).waitFor()
  await click('弹奏说明')
  await page.evaluate(() => globalThis.document.activeElement?.blur())
  await tap('a', 60)
  for (const side of ['ShiftLeft', 'ShiftRight']) {
    const prior = (await stats()).started
    await keys.down(side)
    await attack('a', 61)
    await keys.down('a')
    await keys.up(side)
    await active(61)
    await keys.up('a')
    await active()
    await silent()
    assert.equal((await stats()).started, prior + 1, '操作系统的长按重复事件不得重复起音')
  }
  await keys.down('ShiftLeft')
  await tap('d', 64)
  await keys.up('ShiftLeft')
  await keys.down('Space')
  await attack('a', 60)
  await keys.press('8')
  await note(48, 'A').waitFor()
  await active(60)
  await keys.up('a')
  await active()
  await wait(220)
  assert.ok((await stats()).voices > 0)
  await keys.up('Space')
  await silent()
  for (let i = 0; i < 3; i++) await keys.press('8')
  assert.ok(await button('键盘降八度').isDisabled())
  await tap('n', 21)
  const low = (await stats()).started
  await keys.press('z')
  await wait(75)
  assert.equal((await stats()).started, low)
  await keys.press('9')
  await keys.press('0')
  await click('键盘升八度')
  assert.ok(await button('键盘升八度').isDisabled())
  await tap('1', 108)
  await opened()
  await click('恢复默认音区')
  await closed()
  await note(60, 'A').waitFor()
  console.log('通过小窗口、存储失败重试、重启、双 Shift、移区、延音与 A0 / C8 边界')
  await keys.press('8')
  await click('跟谱练习')
  await cue(60, 'A')
  await keys.press('8')
  await keys.press('q')
  await cue(60, 'A')
  await keys.press('a', { delay: 100 })
  await cue(64, 'D')
  await click('结束练习')
  await note(48, 'A').waitFor()
  await click('播放示范')
  await note(60, 'A').waitFor()
  await click('停止示范')
  await note(48, 'A').waitFor()
  await page.locator('.note-hit').first().click()
  await cue(60, 'A')
  await opened()
  await panel.getByText('专业 · 29 键', { exact: true }).click()
  await click('保存布局')
  await closed()
  await cue(60, 'Q')
  await click('回到开头')
  await note(60, 'Q').waitFor()
  await silent()
  console.log('通过简易跟练、示范自动换区、退出还原手弹区和恢复专业布局')
}
