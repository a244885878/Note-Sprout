import assert from 'node:assert/strict'
import { file, backing } from '../phrase/timing.mjs'
import { library } from '../vocals/vocals.mjs'

export async function whole(page, app, files) {
  assert.ok(!files.length || files.length === 2, '请选择同一首歌的曲谱与伴奏')
  const errors = []
  let network = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) network++
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const workers = () =>
    app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.name === '音芽整曲对照').length)
  const checkWorkers = async (expected) => {
    const end = Date.now() + 3000
    while ((await workers()) !== expected && Date.now() < end)
      await new Promise((r) => setTimeout(r, 80))
    assert.equal(await workers(), expected, '整曲渲染进程未正确创建或回收')
  }
  await click('我的曲库')
  await click('添加曲子')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(files.length ? files : [file, backing()])
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('整曲验收')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const before = await library(page)
  await click('我的曲库')
  await click('钢琴对照')
  const dialog = page.getByRole('dialog', { name: '钢琴对照' })
  const pick = (text) => dialog.getByText(text, { exact: true }).click()
  await dialog.getByRole('combobox', { name: '对照项目' }).click()
  await page
    .locator('.ant-select-item-option-content')
    .filter({ hasText: '综合演奏' })
    .first()
    .click()
  await pick('整曲')
  const strip = dialog.locator('.whole-strip')
  const slider = dialog.getByRole('slider', { name: '整曲播放位置' })
  const position = async () => Number(await slider.getAttribute('aria-valuenow'))
  await strip.waitFor({ timeout: 30000 })
  await checkWorkers(2)
  await pick('片段')
  await strip.waitFor({ state: 'detached' })
  await checkWorkers(0)
  await pick('整曲')
  await strip.waitFor({ timeout: 30000 })
  await checkWorkers(2)
  assert.ok(await button('更喜欢 A').isDisabled())
  if (files.length) await click('下一句')
  const initial = await position()
  await click('播放对照')
  await dialog.getByText(/请再听版本 B/).waitFor({ timeout: 12000 })
  await pick('版本 B')
  await dialog.getByText(/两版都已播放/).waitFor()
  await dialog.getByRole('switch', { name: '加入伴奏' }).click()
  assert.ok(await button('更喜欢 A').isDisabled())
  await dialog.getByRole('switch', { name: '加入伴奏' }).click()
  if (files.length) {
    await page.waitForFunction(
      (start) =>
        Number(
          globalThis.document
            .querySelector('.whole-strip [role=slider]')
            ?.getAttribute('aria-valuenow'),
        ) >=
        start + 5.1,
      initial,
      { timeout: 12000 },
    )
    await click('暂停对照')
    const paused = await position()
    await click('上一句')
    assert.ok((await position()) < paused)
    await click('播放对照')
    await button('暂停对照').waitFor()
    await click('暂停对照')
    await slider.press('End')
    await slider.press('ArrowLeft')
    assert.ok((await position()) > paused)
    await slider.press('Home')
    assert.equal(await position(), 0)
  } else {
    await button('播放对照').waitFor()
    assert.equal(await position(), 0)
    await dialog.getByText(/已听 A [1-9].* B [1-9]/).waitFor()
  }
  await click('听不出区别')
  await dialog.getByText(/整曲涉及/).waitFor()
  await click('重新打乱')
  assert.ok(await button('更喜欢 A').isDisabled())
  await click('从头试听')
  await button('暂停对照').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
  await button('播放对照').waitFor()
  if (!files.length) {
    await page.evaluate(() => globalThis.noteSprout.cancelWhole(2))
    await checkWorkers(0)
    await click('播放对照')
    await click('重新准备')
    await strip.waitFor()
    await checkWorkers(2)
    await click('播放对照')
    await button('暂停对照').waitFor()
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await checkWorkers(0)
  assert.equal(network, 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(await library(page), before)
  console.log('通过整曲切换、分块连续播放、定位、失焦、听评重排和进程清理。')
}
