import assert from 'node:assert/strict'

export async function timbres(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const current = (name) => page.getByRole('button', { name: '选择音色，当前' + name, exact: true })
  const pick = async (from, to) => {
    await current(from).click()
    await page.locator('.tone-menu:visible').evaluate(async (el) => {
      await new Promise((resolve) =>
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
      )
      await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})))
    })
    await page.locator('.instrument-choice:visible').getByText(to, { exact: true }).click()
    await current(to).waitFor()
    await page.locator('.instrument-choice:visible').first().waitFor({ state: 'hidden' })
  }
  const state = async (voices, delay = 170) => {
    await new Promise((resolve) => setTimeout(resolve, delay))
    const info = await app.evaluate(({ app }) =>
      process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/main.js')('./audio.node')
        .status(),
    )
    assert.equal(info.muted, 1)
    assert.equal(info.dropped, 0)
    assert.equal(info.voices, voices)
    if (voices) assert.ok(info.peak > 0)
  }
  await pick('钢琴', '八音盒')
  await page.keyboard.press('q', { delay: 25 })
  await state(1, 260)
  await page.keyboard.press('q')
  await state(2)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
  await state(0)
  await pick('八音盒', '民谣吉他')
  // 焦点留在音色按钮时空格用于打开菜单，点回谱面后才是踏板。
  await page
    .locator('.notation')
    .first()
    .click({ position: { x: 12, y: 12 } })
  assert.equal(await page.evaluate(() => globalThis.document.activeElement?.tagName), 'BODY')
  await page.keyboard.down('q')
  await state(1)
  await page.keyboard.down('Space')
  await page.keyboard.up('q')
  await state(0)
  await page.keyboard.up('Space')
  await pick('民谣吉他', '钢琴')
  await page.keyboard.down('w')
  await state(1)
  await page.keyboard.up('w')
  await state(0)
  assert.deepEqual(errors, [])
  console.log('通过八音盒触发、叠音和失焦，木吉他切音，切回钢琴')
}
