import assert from 'node:assert/strict'
import { recordSignal } from './waveExport.mjs'

export async function mixing(page, app) {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { dialog, work, click, button } = await recordSignal(page, app, 2150)
  const editor = page.getByRole('dialog', { name: '人声对齐' })
  const field = (name) => editor.getByRole('spinbutton', { name: name + '毫秒' })
  const latest = () => page.evaluate(async () => (await globalThis.noteSprout.takes.list())[0])
  const voice = dialog.getByRole('slider', { name: '人声回放音量' })
  await click('人声对齐')
  await field('整体偏移').fill('112')
  await field('末尾微调').fill('-3')
  await editor.getByRole('button', { name: /取\s*消/ }).click()
  await editor.waitFor({ state: 'detached' })
  assert.ok(await button('保存混音').isDisabled())
  await click('人声对齐')
  assert.equal(await field('整体偏移').inputValue(), '0')
  await field('整体偏移').fill('100')
  await field('末尾微调').fill('-5')
  await click('听开头')
  await button('暂停试听').waitFor()
  await click('听最后 6 秒')
  await click('暂停试听')
  await click('应用对齐')
  await editor.waitFor({ state: 'detached' })
  await voice.press('ArrowLeft')
  await click('保存混音')
  await dialog.getByText('混音已保存').waitFor()
  const expected = { levels: [100, 100, 99], alignment: { offsetMs: 100, driftMs: -5 } }
  assert.deepEqual((await latest()).mix, expected)
  const stats = await page.evaluate(async (id) => {
    const api = globalThis.noteSprout.takes
    const input = await api.read(id, 0)
    const shifted = await api.read(id, 0, { offsetMs: 100, driftMs: 0 })
    const check = await api.read(id, 0, { offsetMs: -501, driftMs: 0 })
    const invalid = await api.saveMix({ id, levels: [2, 45, -2] })
    return [
      shifted.voice.every((s, i) => s === (input.voice[i - 9600] ?? 0)),
      shifted.band.every((s, i) => s === input.band[i]),
      check,
      invalid,
    ]
  }, work.id)
  assert.deepEqual(stats, [true, true, null, false])
  await page.reload()
  await click('录音与作品')
  assert.equal(await voice.getAttribute('aria-valuenow'), '99')
  await click('导出 WAV')
  const box = page.getByRole('dialog', { name: '导出混音' })
  assert.match(await box.innerText(), /人声起点 100 ms · 末尾另调 -5 ms/)
  await click('返回')
  await box.waitFor({ state: 'detached' })
  await click('人声对齐')
  await click('恢复原位')
  await click('应用对齐')
  await editor.waitFor({ state: 'detached' })
  await click('保存混音')
  await dialog.getByText('混音已保存').waitFor()
  assert.deepEqual((await latest()).mix.alignment, { offsetMs: 0, driftMs: 0 })
  assert.deepEqual(errors, [])
  console.log('通过对齐试听、取消、三轨保存、重开恢复、导出同步与恢复原位')
}
