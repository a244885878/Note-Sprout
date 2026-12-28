import assert from 'node:assert/strict'
import { example, enter, library, tone } from './vocals.mjs'
import { harmonic } from './pitch.mjs'

// 三组完全相同的定频信号。第一组的中间音故意标低一个八度。
export function layerFiles() {
  const score = example()
  const data = JSON.parse(score.buffer)
  data.phrasing = [0, 5000, 10000].flatMap((t) =>
    Array.from({ length: 5 }, (_, i) => [
      t + i * 300,
      t + (i + 1) * 300,
      i === 2 && !t ? 57 : 69,
      72,
    ]),
  )
  data.sections[0].bars = Array(6).fill('C 1-------')
  return [
    { ...score, buffer: Buffer.from(JSON.stringify(data)) },
    { ...tone(12, 0, 22050, 2), name: 'time.backing.wav' },
    harmonic(12),
  ]
}

export async function openLayers(page, args) {
  const files = args.length ? args : layerFiles()
  const d = await enter(page, files)
  await d.getByText('叠唱', { exact: true }).click()
  await d.locator('input[type=file]').setInputFiles(files[2])
  await d.getByRole('button', { name: '开始复核' }).click()
  await d
    .getByRole('radiogroup', { name: '筛选叠唱' })
    .or(d.getByText(/没有找到可对照/))
    .waitFor({ timeout: 25000 })
  return d
}
export async function layers(page, args) {
  assert.ok(!args.length || args.length === 3, '请依次传入本机谱面、伴奏和人声')
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const d = await openLayers(page, args)
  const {
    rows: [original],
  } = await library(page)
  const button = (name) => d.getByRole('button', { name, exact: true })
  const play = (name) =>
    d.getByRole('radiogroup', { name: '复核试听' }).getByText(name, { exact: true }).click()
  const filter = (name) =>
    d.getByRole('radiogroup', { name: '筛选叠唱' }).getByText(name, { exact: true }).click()
  const check = d.getByRole('checkbox', { name: '采用此处调整' })
  const empty = !!(await d.getByText(/没有找到可对照/).count())
  const suggested = !!(await check.count())
  if (!args.length) assert.ok(suggested)
  if (!empty) {
    const band = d.getByRole('switch', { name: '复核加入伴奏' })
    await button('播放复核试听').click()
    await button('暂停复核试听').waitFor()
    await band.click()
    const alternatives = d.getByRole('combobox', { name: '对照乐句' })
    if (!args.length) assert.equal(await alternatives.count(), 1)
    if (await alternatives.count()) {
      await play('相似句')
      assert.ok(await band.isDisabled())
      await play('人声')
      assert.ok(await band.isDisabled())
      await play('原谱')
      assert.equal(await band.getAttribute('aria-checked'), 'true')
      if (!args.length) {
        await alternatives.click()
        await page
          .locator('.ant-select-item-option-content')
          .filter({ hasText: '0:10.600' })
          .click()
        await button('播放复核试听').click()
        await play('相似句')
      }
    }
    if (!suggested) {
      assert.ok(await button('另存修订').isDisabled())
      assert.ok(await d.getByRole('radio', { name: '建议', exact: true }).isDisabled())
    }
  }
  if (!suggested) {
    await page.keyboard.press('Escape')
    await d.waitFor({ state: 'detached' })
    assert.deepEqual((await library(page)).rows, [original])
    assert.deepEqual(errors, [])
    console.log('通过叠唱复核，无换键建议，保留原谱。相似异音', !empty)
    return
  }
  await play('建议')
  await button('重播').click()
  await check.check()
  await filter('只复听')
  assert.equal(await check.count(), 0)
  await filter('已选')
  await button('另存修订').click()
  await d.getByRole('checkbox', { name: /副本保留/ }).uncheck()
  await d.getByRole('textbox', { name: '副本曲名' }).fill('叠唱验收')
  await button('保存副本').click()
  await d.waitFor({ state: 'detached' })
  await page.reload()
  await page.getByRole('button', { name: '我的曲库' }).click()
  await page.getByRole('button', { name: '选择曲目 叠唱验收' }).waitFor()
  const { rows, keys } = await library(page)
  assert.deepEqual(keys, ['backing:' + original.id])
  assert.deepEqual(
    rows.find((r) => r.id === original.id),
    original,
  )
  const copy = rows.find((r) => r.title === '叠唱验收')
  assert.deepEqual(copy.sections, original.sections)
  const changed = copy.notes.filter(([on, off, key, velocity], i) => {
    const note = original.notes[i]
    assert.deepEqual([on, off, velocity], [note[0], note[1], note[3]])
    return key !== note[2]
  })
  assert.equal(changed.length, 1)
  if (!args.length) assert.equal(changed[0][2], 69)
  assert.deepEqual(errors, [])
  console.log('通过叠唱复核、切换相似句、单独换键与保存重载')
}
