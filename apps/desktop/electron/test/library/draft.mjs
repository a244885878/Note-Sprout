import assert from 'node:assert/strict'
import { openPitch, harmonic } from '../vocals/pitch.mjs'
import { library } from '../vocals/vocals.mjs'

// 初始标低半音。先换键后才形成同键连击，第二轮应实际读取第一轮的结果。
export async function startDraft(page) {
  const dialog = await openPitch(page, [])
  const checkbox = dialog.getByRole('checkbox', { name: '采用此处调整' })
  await checkbox.check()
  await dialog.getByRole('button', { name: '加入草稿' }).click()
  await dialog.getByText('音高 1 处', { exact: true }).waitFor()
  return dialog
}

export async function drafts(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const d = await startDraft(page)
  const first = await library(page)
  assert.equal(first.rows.length, 1)
  assert.equal(first.keys.length, 1)
  const click = (name) => d.getByRole('button', { name, exact: true }).click()
  const keyboard = async (leave) => {
    await page.keyboard.press('Escape')
    const confirm = page.getByText(/关闭后将清除本轮选择和内存草稿/)
    await confirm.waitFor()
    await page.getByRole('button', { name: leave ? '放弃调整' : '继续复核', exact: true }).click()
    await confirm.waitFor({ state: 'detached' })
  }
  await keyboard(false)
  assert.ok(await d.getByRole('radio', { name: '音高', exact: true }).isDisabled())
  async function addBoundary() {
    await click('开始复核')
    await d
      .getByRole('radiogroup', { name: '筛选交界' })
      .getByText('同键连击', { exact: true })
      .click()
    await d.getByText(/前音松键提前 7 毫秒/).waitFor()
    await d.getByRole('checkbox', { name: '采用此处调整' }).check()
    await click('加入草稿')
    await d.getByText('音高 1 处、音符交界 1 处', { exact: true }).waitFor()
  }
  await addBoundary()
  await click('撤回上一步')
  await d.getByText('音高 1 处', { exact: true }).waitFor()
  await addBoundary()
  assert.deepEqual(await library(page), first)
  await click('另存草稿')
  const title = d.getByRole('textbox', { name: '副本曲名' })
  await title.fill('交界验收')
  // 同名已经允许。模拟一次实际写入失败，核对草稿仍可返回、重试。
  await page.evaluate(() => {
    const proto = globalThis.IDBDatabase.prototype
    const transaction = proto.transaction
    proto.transaction = function (stores, mode, ...rest) {
      if (this.name === 'notesprout.collection' && mode === 'readwrite') {
        proto.transaction = transaction
        throw new globalThis.DOMException('quota', 'QuotaExceededError')
      }
      return transaction.call(this, stores, mode, ...rest)
    }
  })
  await click('保存副本')
  await d.getByText(/空间不足/).waitFor()
  assert.deepEqual(await library(page), first)
  await click('返回复核')
  await click('另存草稿')
  await title.fill('两项修订')
  await d.getByRole('checkbox', { name: /同步更新练习谱.*1 个键位/ }).check()
  await click('保存副本')
  await d.waitFor({ state: 'detached' })
  await page.reload()
  const { keys, rows } = await library(page)
  const original = first.rows[0],
    copy = rows.find((r) => r.title === '两项修订')
  assert.equal(rows.length, 2)
  assert.deepEqual(keys, ['backing:' + original.id, 'backing:' + copy.id].sort())
  assert.deepEqual(
    rows.find((r) => r.id === original.id),
    original,
  )
  assert.deepEqual(copy.notes[0], [0, 393, 69, 70])
  assert.deepEqual(copy.notes.slice(1), original.notes.slice(1))
  assert.equal(copy.sections[0].bars[0].pitches[0], 69)
  await page.getByRole('button', { name: '我的曲库' }).click()
  await page.getByRole('button', { name: '人声复核' }).click()
  await d.getByRole('button', { name: '开始复核' }).waitFor()
  assert.equal(await d.getByRole('button', { name: '另存草稿' }).count(), 0)
  await d.getByText('音高', { exact: true }).click()
  await d.locator('input[type=file]').setInputFiles(harmonic())
  await click('开始复核')
  await d.getByRole('checkbox', { name: '采用此处调整' }).check()
  await keyboard(true)
  await d.waitFor({ state: 'detached' })
  assert.deepEqual(await library(page), { rows, keys })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('通过内存草稿、多项串联、放弃确认、撤回、写入失败恢复与单次保存')
}
