import assert from 'node:assert/strict'
import { file, backing } from '../phrase/timing.mjs'
import { library } from '../vocals/vocals.mjs'

export async function choosePerformance(page, subject) {
  const d = page.getByRole('dialog', { name: '钢琴对照' })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  await button('我的曲库').click()
  await button('钢琴对照').click()
  await button('播放对照').waitFor()
  await d.getByRole('combobox', { name: '对照项目' }).click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: subject }).first().click()
  await button('播放对照').waitFor()
  await button('播放对照').click()
  await d.getByText('请再听版本 B 的琴声。').waitFor()
  await d.getByText('版本 B', { exact: true }).click()
  await button('听不出区别').click()
  await button('在演奏室试用' + subject).waitFor()
  return d
}

export async function performanceTrial(page, app, subject = '乐句力度') {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const leave = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.music-dialog.comparison').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.locator('.music-dialog.collection').waitFor({ state: 'detached' })
  }
  async function add(input, title) {
    await click('我的曲库')
    await click('添加曲子')
    await page.locator('input[type=file]').first().setInputFiles([input, backing()])
    await page.getByRole('textbox', { name: '曲名', exact: true }).fill(title)
    await click('添加并选用')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  async function select(title) {
    await click('我的曲库')
    await click('选择曲目 ' + title)
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  const base = JSON.parse(file.buffer)
  if (subject === '段落变化' || subject === '综合演奏') {
    const [a, b] = base.sections[0].bars
    base.sections = [
      { name: '前段', bars: [a] },
      { name: '后段', chorus: true, bars: [b] },
    ]
  }
  const other = structuredClone(base)
  other.phrasing.at(-1)[3] -= 6
  await add({ ...file, buffer: Buffer.from(JSON.stringify(other)) }, '另一个版本')
  await add({ ...file, buffer: Buffer.from(JSON.stringify(base)) }, '乐句验收')
  const score = await library(page)
  await app.evaluate(({ ipcMain }) => {
    globalThis.phraseEvents = []
    ipcMain.on('studio:command', (_, c) => {
      if (c.type === 'strike' && !c.note.manual) globalThis.phraseEvents.push(c.note)
    })
  })
  const read = () => app.evaluate(() => globalThis.phraseEvents.splice(0))
  const run = async () => {
    await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
    await read()
    await click('播放示范')
    await button('暂停示范').waitFor()
    await button('播放示范').waitFor()
    const events = await read()
    assert.equal(events.length, 4)
    return events.map((note) => ({
      ...note,
      id: 0,
      at: Math.round((note.at - events[0].at) * 48000),
    }))
  }
  const initial = await run()
  const d = await choosePerformance(page, subject)
  await d.getByText(/本段涉及/).waitFor()
  await click('在演奏室试用' + subject)
  await button('恢复原声').waitFor()
  await leave()
  const after = await run()
  assert.notDeepEqual(after, initial)
  const field = subject === '连奏与换气' ? 'duration' : 'velocity'
  for (const [i, changed] of after.entries()) {
    // 计时谱配的是全静音分轨。乐队示范仍按试用后的力度计算主奏电平；
    // 单独核对两个版本的目标值，再比较其余字段，不能把电平差算作第二项演奏变化。
    for (const event of [initial[i], changed]) {
      const expected =
        10 ** (-27 / 20) * (event.velocity / 70) ** (event.velocity < 70 ? 0.45 : 0.8)
      assert.ok(Math.abs(event.leadRms - expected) < 1e-8, '主奏补偿与试用力度不匹配')
      assert.equal(event.contour, undefined)
    }
    const n = { ...changed, leadRms: initial[i].leadRms }
    if (subject === '综合演奏') {
      const plain = { ...n, velocity: initial[i].velocity, duration: initial[i].duration }
      delete plain.tail
      assert.deepEqual(plain, initial[i])
      if (!i) {
        assert.ok(
          n.tail && n.velocity !== initial[0].velocity && n.duration !== initial[0].duration,
        )
      }
      continue
    }
    if (subject === '乐句踏板') {
      const plain = { ...n }
      if (n.tail !== undefined) assert.ok(n.tail >= 0.14 && n.tail <= 0.48)
      delete plain.tail
      assert.deepEqual(plain, initial[i])
      continue
    }
    assert.deepEqual({ ...n, [field]: initial[i][field] }, initial[i])
    if (field === 'velocity')
      assert.ok(Math.abs(26 * Math.log10(n.velocity / initial[i].velocity)) <= 1.451)
  }
  await select('另一个版本')
  const untouched = await run()
  assert.deepEqual(untouched.slice(0, 3), initial.slice(0, 3))
  assert.notEqual(untouched.at(-1).touch, initial.at(-1).touch)
  await select('乐句验收')
  await click('我的曲库')
  await click('钢琴对照')
  await click('恢复原声')
  await button('恢复原声').waitFor({ state: 'detached' })
  await leave()
  assert.deepEqual(await run(), initial)
  assert.deepEqual(await library(page), score)
  assert.deepEqual(errors, [])
  console.log('通过整句盲听、单因素试用、原生出声事件核对、恢复与原谱保护。', subject)
}

export async function passages(page, files, subject, target) {
  assert.equal(files.length, 2, '请传入本机谱和伴奏')
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await click('我的曲库')
  await click('添加曲子')
  await page.locator('input[type=file]').first().setInputFiles(files)
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('长曲片段')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const score = await library(page)
  await click('我的曲库')
  await click('钢琴对照')
  const d = page.getByRole('dialog', { name: '钢琴对照' })
  await d.getByRole('combobox', { name: '对照项目' }).click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: subject }).first().click()
  const start = d.getByLabel('起点秒数', { exact: true })
  for (let i = 0; i < 2; i++) {
    const previous = await start.inputValue()
    await click(target)
    await button('播放对照').waitFor()
    assert.notEqual(previous, await start.inputValue())
  }
  await click('播放对照')
  await d.getByText('请再听版本 B 的琴声。').waitFor()
  await d.getByText('版本 B', { exact: true }).click()
  await click('听不出区别')
  await d.getByText(/本段涉及/).waitFor()
  await page.keyboard.press('Escape')
  await d.waitFor({ state: 'detached' })
  assert.deepEqual(await library(page), score)
  assert.deepEqual(errors, [])
  console.log('通过长曲定位、重新选段、同步盲听、退出与原谱保护。', subject)
}
