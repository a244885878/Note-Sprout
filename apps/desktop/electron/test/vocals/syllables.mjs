import assert from 'node:assert/strict'
import { backing } from '../phrase/timing.mjs'
import { example, enter, library, tone } from './vocals.mjs'

export function syllableFiles() {
  const score = example(),
    data = JSON.parse(score.buffer)
  data.bpm = 150
  data.phrasing = [
    [0, 200, 57, 70],
    [200, 600, 57, 80],
    [600, 800, 57, 72],
    [1100, 1245, 60, 72],
    [1250, 1518, 61, 67],
  ]
  data.expression = data.phrasing.map(([start, end], i) => {
    const count = Math.ceil((end - start) / 10)
    return {
      step: 0.01,
      levels: Array(count).fill(0.9),
      cents: Array(count).fill(0),
      brightness: Array.from({ length: count }, (_, j) => (i === 1 ? (j >= 20 ? 85 : 15) : 45)),
      backingDb: -24,
      pianoDipDb: i === 1 ? 4 : 0,
      pianoBalanceDb: 1,
    }
  })
  const clip = tone(4, 0)
  // 不给下一音伴奏测量值，只走元音换字检查。两种判断冲突另有单测。
  data.expression[2] = null
  let phase = 0
  for (let i = 0; i < 22050; i++) {
    const p = (2 * Math.PI * 220 * (i + 1)) / 22050
    clip.buffer.writeInt16LE(
      Math.trunc(4000 * (Math.sin(p) + (i >= 8820 ? 0.7 : 0.05) * Math.sin(5 * p))),
      44 + i * 2,
    )
    const slide = Math.max(0, Math.min(1, (i / 22.05 - 186) / 130))
    phase += 2 * Math.PI * (440 / 22050) * 2 ** ((60 + slide - 69) / 12)
    clip.buffer.writeInt16LE(
      Math.round(32767 * 0.3 * (Math.sin(phase) + 0.12 * Math.sin(4 * phase))),
      44 + (i + 22050) * 2,
    )
  }
  return [{ ...score, buffer: Buffer.from(JSON.stringify(data)) }, backing(), clip]
}
export async function openGroups(page, args) {
  const input = args.length ? args : syllableFiles()
  const d = await enter(page, input)
  const choose = (file) => d.locator('input[type=file]').setInputFiles(file)
  const start = () => d.getByRole('button', { name: '开始复核' }).click()
  await d.getByText('拆音合音', { exact: true }).click()
  if (!args.length) {
    await choose(tone(4, 0))
    await start()
    await d.getByText(/未找到有足够依据/).waitFor()
  }
  await choose(input[2])
  await start()
  await d.getByRole('radiogroup', { name: '筛选拆合' }).waitFor({ timeout: 15000 })
  return d
}

export async function syllables(page, args) {
  assert.ok(!args.length || args.length === 3, '请依次传入有拆音建议的本机谱面、伴奏和人声')
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const d = await openGroups(page, args)
  const {
    rows: [original],
  } = await library(page)
  const button = (name) => d.getByRole('button', { name, exact: true })
  const filter = (name) =>
    d.getByRole('radiogroup', { name: '筛选拆合' }).getByText(name, { exact: true }).click()
  const choose = d.getByRole('checkbox', { name: '采用此处调整' })
  const total = await d.getByText(/^1 \/ \d+ 处$/).innerText()
  await filter('拆音')
  await d.getByText(/拆音 · 原谱 1 次，建议 2 次/).waitFor()
  await button('播放复核试听').click()
  await d.getByRole('radiogroup', { name: '复核试听' }).getByText('建议', { exact: true }).click()
  await button('重播').click()
  await choose.check()
  if (!args.length) {
    await filter('同键连击')
    assert.ok(await choose.isChecked())
    await filter('合音')
    await d.getByText(/合音 · 原谱 2 次，建议 1 次/).waitFor()
    await button('播放复核试听').click()
    await choose.check()
  }
  await filter('已选')
  await button('另存修订').click()
  await d.getByRole('checkbox', { name: /副本保留/ }).uncheck()
  await d.getByRole('textbox', { name: '副本曲名' }).fill('拆合验收')
  await button('保存副本').click()
  await d.waitFor({ state: 'detached' })
  await page.reload()
  await page.getByRole('button', { name: '我的曲库' }).click()
  await page.getByRole('button', { name: '选择曲目 拆合验收' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '播放示范' }).first().click()
  await page.getByRole('button', { name: '暂停示范' }).first().waitFor()
  await page.getByRole('button', { name: '停止示范' }).first().click()
  const { rows, keys } = await library(page)
  assert.deepEqual(keys, ['backing:' + original.id])
  assert.deepEqual(
    rows.find((r) => r.id === original.id),
    original,
  )
  const copy = rows.find((r) => r.title === '拆合验收')
  assert.deepEqual(copy.sections, original.sections)
  if (args.length) {
    assert.equal(copy.notes.length, original.notes.length + 1)
    const kept = new Set(copy.notes.map((n) => JSON.stringify(n)))
    assert.equal(original.notes.filter((n) => !kept.has(JSON.stringify(n))).length, 1)
  } else {
    assert.equal(copy.notes.length, 5)
    assert.equal(copy.notes[2][0] - copy.notes[1][1], 7)
    assert.deepEqual(copy.notes[4], [1100, 1518, 61, 70])
  }
  assert.deepEqual(errors, [])
  console.log(
    '通过拆合复核、按组保存、原谱保护、重载与静音回放。候选',
    total,
    '音数变化',
    copy.notes.length - original.notes.length,
  )
}
