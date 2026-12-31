import assert from 'node:assert/strict'
import { samples } from '../studio/samples.mjs'
import { checkResults } from './results.mjs'

export async function compare(page, app, paired = false) {
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click({ timeout: 6000 })
  await click('我的曲库')
  if (!app) {
    await button('添加曲子').waitFor()
    assert.equal(await button('钢琴对照').count(), 0)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    return
  }
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const snapshot = () =>
    app.evaluate(({ app }) => {
      const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
      return load('./audio.node').status()
    })
  const before = await snapshot()
  assert.equal(before.muted, 1)
  assert.ok(
    await page.evaluate(() =>
      globalThis.noteSprout.preview({ frames: -1, notes: [] }).then(
        () => false,
        () => true,
      ),
    ),
  )
  const dialog = page.getByRole('dialog', { name: '钢琴对照' })
  const heardA = () => dialog.getByText('请再听版本 B 的琴声。').waitFor()
  await click('钢琴对照')
  await dialog.waitFor({ timeout: 8000 })
  const play = button('播放对照')
  await play.or(dialog.locator('.ant-alert')).first().waitFor({ timeout: 15000 })
  assert.ok(await play.isVisible(), (await dialog.innerText()).slice(-100))
  assert.equal(await button('更喜欢 A').isDisabled(), true)
  const accompaniment = page.getByRole('switch', { name: '加入伴奏' })
  assert.equal(await accompaniment.count(), paired ? 1 : 0)
  await click('播放对照')
  await button('暂停对照').waitFor()
  await heardA()
  if (paired) {
    await click('暂停对照')
    await accompaniment.click()
    assert.ok(await button('更喜欢 A').isDisabled())
    await click('从头试听')
    await heardA()
  }
  await page.getByText('版本 B', { exact: true }).click()
  await click('暂停对照')
  await click('从头试听')
  await button('暂停对照').waitFor()
  await dialog.getByText('两版都已播放，选好后揭晓。').waitFor()
  if (!paired) {
    await dialog.getByText('补充评分和关注点（可选）').click()
    await dialog.getByRole('spinbutton', { name: '版本 A 自然度' }).fill('7.5')
    assert.ok(await button('听不出区别').isDisabled())
    await dialog.getByRole('spinbutton', { name: '版本 B 自然度' }).fill('7.5')
    await dialog.getByRole('combobox', { name: '关注点' }).click()
    await page.locator('.ant-select-item-option-content').filter({ hasText: '力度变化' }).click()
  }
  await click('听不出区别')
  assert.match(await dialog.innerText(), /版本 A 是(网页版|桌面原生)，版本 B 是(网页版|桌面原生)/)
  await click('重新打乱')
  assert.equal(await button('更喜欢 B').isDisabled(), true)
  if (!paired) {
    assert.equal(await page.evaluate(() => globalThis.noteSprout.setPiano('__proto__')), false)
    const select = async (field, option, ready = true) => {
      await dialog.getByRole('combobox', { name: field }).click()
      await page
        .locator('.ant-select-item-option-content')
        .filter({ hasText: new RegExp('^' + option + '$') })
        .first()
        .click()
      if (ready) await play.waitFor({ timeout: 12000 })
    }
    await select('对照项目', '长音音准')
    await select('试键音高', '低音 A2')
    await select('对照项目', '尾音衰减')
    await select('对照项目', '琴弦共鸣')
    assert.ok(await dialog.getByText('共鸣试音', { exact: true }).isVisible())
    await click('播放对照')
    await heardA()
    await page.getByText('版本 B', { exact: true }).click()
    await click('听不出区别')
    await click('在演奏室试用琴弦共鸣')
    await button('恢复原声').waitFor()
    await dialog.getByText('曲谱片段', { exact: true }).click()
    await play.waitFor({ timeout: 12000 })
    await click('恢复原声')
    await button('恢复原声').waitFor({ state: 'hidden' })
    console.log('通过：同键共鸣、曲谱片段、试用和恢复')
    await select('对照项目', '音准与衰减')
    await click('播放对照')
    await heardA()
    await page.getByText('版本 B', { exact: true }).click()
    await click('更喜欢 B')
    await checkResults(page, app, dialog)
    await click('在演奏室试用音准与衰减')
    await button('恢复原声').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.music-dialog.comparison').waitFor({ state: 'detached' })
    await click('钢琴对照')
    await click('恢复原声')
    assert.equal(await dialog.getByText(/本轮听评记录/).count(), 0)
    await button('恢复原声').waitFor({ state: 'hidden' })
    await play.waitFor()
    console.log('通过：试键、校音、尾音、演奏室试用和恢复原声')
    await samples(dialog, button, select)
  }
  const start = dialog.getByRole('spinbutton', { name: '起点秒数' })
  if (await start.isEnabled()) {
    await start.fill('1')
    await start.fill('2')
    await start.press('Enter')
    await play.waitFor({ timeout: 12000 })
    await dialog.getByText('0:02', { exact: true }).waitFor()
  }
  await click('播放对照')
  await button('暂停对照').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.music-dialog.comparison').waitFor({ state: 'detached' })
  await button('钢琴对照').waitFor()
  await page.waitForFunction(
    () => !!globalThis.document.activeElement?.closest('.music-dialog.collection'),
  )
  await page.keyboard.press('Escape')
  await page.locator('.music-dialog.collection').waitFor({ state: 'detached' })
  await click('我的曲库')
  await click('钢琴对照')
  await dialog.waitFor()
  await dialog.getByRole('button', { name: '关闭' }).click()
  await page.locator('.music-dialog.comparison').waitFor({ state: 'detached' })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await page.locator('.music-dialog.collection').waitFor({ state: 'detached' })
  const after = await snapshot()
  assert.ok(after.frames > before.frames)
  assert.equal(after.started, before.started)
  assert.equal(after.muted, 1)
  assert.deepEqual(errors, [])
  console.log('通过：钢琴对照、切换版本、投票揭晓、重排、取消，实时声部不受影响')
}
