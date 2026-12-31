import assert from 'node:assert/strict'
import { backing } from '../phrase/timing.mjs'
import { example, enter, library, tone } from './vocals.mjs'

// 固定 440 Hz 及其泛音。以错误的标记验证建议、保留和同步三种路径。
export function harmonic(seconds = 4) {
  const input = tone(seconds)
  for (let i = 0; i < seconds * 22050; i++) {
    const phase = (2 * Math.PI * 440 * i) / 22050
    input.buffer.writeInt16LE(
      Math.round(7000 * Math.sin(phase) + 1900 * Math.sin(2 * phase) + 1000 * Math.sin(3 * phase)),
      44 + 2 * i,
    )
  }
  return input
}
export function pitchFiles() {
  const score = example()
  const data = JSON.parse(score.buffer)
  data.phrasing = [68, 69, 57, 69, 63].map((key, i) => [i * 400, i * 400 + 400, key, 70])
  data.sections[0].bars[0] = {
    symbol: 'C',
    pitches: [68, null, 69, 56, null, 69, 63, null],
    strengths: [76, 70, 63, 69, 74],
  }
  return [{ ...score, buffer: Buffer.from(JSON.stringify(data)) }, backing(), harmonic()]
}
export async function openPitch(page, args) {
  const files = args.length ? args : pitchFiles()
  const dialog = await enter(page, files)
  await dialog.getByText('音高', { exact: true }).click()
  await dialog.locator('input[type=file]').setInputFiles(files[2])
  const start = dialog.getByRole('button', { name: '开始复核' })
  if (args.length) {
    await start.click()
    // 复核可能在弹窗布局动画结束前完成。用键盘直接验证取消，不依赖鼠标坐标。
    const cancel = dialog.getByRole('button', { name: '取消复核' })
    await cancel.waitFor()
    assert.ok(await cancel.isEnabled())
    await cancel.press('Enter')
    await dialog.getByRole('button', { name: '取消复核' }).waitFor({ state: 'detached' })
    await start.waitFor()
  }
  await start.click()
  await dialog.getByRole('radiogroup', { name: '筛选音高' }).waitFor({ timeout: 25000 })
  return dialog
}
export async function pitch(page, args) {
  assert.ok(!args.length || args.length === 3, '请依次传入本机谱面、伴奏和人声')
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const d = await openPitch(page, args)
  const button = (name) => d.getByRole('button', { name, exact: true })
  const filter = (name) =>
    d.getByRole('radiogroup', { name: '筛选音高' }).getByText(name, { exact: true }).click()
  const selected = d.getByRole('checkbox', { name: '采用此处调整' })
  const {
    rows: [original],
  } = await library(page)
  if (!args.length) {
    await d.getByText('1 / 2 处', { exact: true }).waitFor()
    await d.getByText('建议升高 1 个半音').waitFor()
    await selected.check()
    await filter('八度')
    await d.getByText('建议升高 12 个半音').waitFor()
    await selected.check()
    await filter('待确认')
    await d.getByText('待确认，保留原键').waitFor()
    assert.ok(await d.getByRole('radio', { name: '建议', exact: true }).isDisabled())
    assert.equal(await selected.count(), 0)
  }
  await filter('建议换键')
  if (await d.getByText(/此筛选下没有/).count()) {
    assert.ok(args.length)
    await filter('全部')
    assert.ok(await button('另存修订').isDisabled())
    await button('播放复核试听').click()
    await button('暂停复核试听').waitFor()
    await page.keyboard.press('Escape')
    await d.waitFor({ state: 'detached' })
    assert.deepEqual((await library(page)).rows, [original])
    assert.deepEqual(errors, [])
    console.log('通过音高复核，保留全部原键，未生成副本')
    return
  }
  await button('播放复核试听').click()
  await d.getByRole('radiogroup', { name: '复核试听' }).getByText('建议', { exact: true }).click()
  await button('重播').click()
  if (args.length) await selected.check()
  await button('另存修订').click()
  if (!args.length) {
    const sync = d.getByRole('checkbox', { name: /同步更新练习谱.*1 个键位/ })
    assert.ok(!(await sync.isChecked()))
    await sync.check()
  }
  await d.getByRole('checkbox', { name: /副本保留/ }).uncheck()
  await d.getByRole('textbox', { name: '副本曲名' }).fill('音高验收')
  await button('保存副本').click()
  await d.waitFor({ state: 'detached' })
  await page.reload()
  await page.getByRole('button', { name: '我的曲库' }).click()
  await page.getByRole('button', { name: '选择曲目 音高验收' }).waitFor()
  const { rows, keys } = await library(page)
  assert.deepEqual(keys, ['backing:' + original.id])
  assert.deepEqual(
    rows.find((r) => r.id === original.id),
    original,
  )
  const copy = rows.find((r) => r.title === '音高验收')
  const changed = copy.notes.filter(([start, end, key, velocity], i) => {
    const before = original.notes[i]
    assert.deepEqual([start, end, velocity], [before[0], before[1], before[3]])
    return before[2] !== key
  })
  assert.equal(changed.length, args.length ? 1 : 2)
  if (!args.length) {
    const expected = structuredClone(original.sections)
    expected[0].bars[0].pitches[0] = 69
    assert.deepEqual(copy.sections, expected)
    assert.ok(changed.every((n) => n[2] === 69))
  } else assert.deepEqual(copy.sections, original.sections)
  assert.deepEqual(errors, [])
  console.log('通过音高复核、单项试听、手改保护和另存，修订音数', changed.length)
}
