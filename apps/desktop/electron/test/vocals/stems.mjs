import assert from 'node:assert/strict'
import { enter, library, tone } from './vocals.mjs'
import { harmonic } from './pitch.mjs'
export async function openStems(page, args = []) {
  const d = await enter(page, args)
  await d.locator('input[type=file]').setInputFiles(args[2] ?? tone())
  await d.getByRole('button', { name: '分轨对照', exact: true }).click()
  return d
}
export async function stems(page, args) {
  assert.ok(!args.length || args.length === 4, '请传入曲谱、伴奏、人声和另一份同长度 WAV')
  const errors = []
  let remote = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) remote++
  })
  const d = await openStems(page, args)
  const before = await library(page)
  const button = (name) => d.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const files = d.locator('input[type=file]')
  const choose = async (file) => {
    await files.last().setInputFiles(file)
    await click('准备盲听')
  }
  const audition = async () => {
    await button('播放分轨试听').waitFor({ timeout: 7000 })
    assert.ok(await button('听不出区别').isDisabled())
    await click('播放分轨试听')
    await d.getByText(/再听一遍版本 B/).waitFor()
    await d.getByText('版本 B', { exact: true }).click()
    await d.getByText('更喜欢哪一版？', { exact: true }).waitFor()
    await click('暂停分轨试听')
    await click('听不出区别')
    await d.getByText(/版本 A 是.*对照轨已调整/).waitFor()
    await click('重新打乱')
    assert.ok(await button('听不出区别').isDisabled())
    await click('重播')
    await button('暂停分轨试听').waitFor()
    if (args.length) {
      await click('下一段')
      await button('播放分轨试听').waitFor()
      await click('上一段')
      assert.ok(await button('听不出区别').isDisabled())
    }
    await click('重选分轨')
  }
  assert.ok(await button('准备盲听').isDisabled())
  await choose(args[2] ?? tone())
  await d.getByText(/两份分轨的采样相同/).waitFor()
  if (!args.length) {
    await choose(tone(2))
    await d.getByText(/两份分轨时长相差/).waitFor()
    await choose(tone(4, 0))
    await d.getByText(/接近静音/).waitFor()
    await click('重选分轨')
  }
  await choose(args[3] ?? harmonic())
  await audition()
  await d.getByText('伴奏', { exact: true }).click()
  assert.ok(await button('准备盲听').isDisabled())
  if (args.length) {
    await choose(args[1])
    await d.getByText(/两份分轨的采样相同/).waitFor()
  } else {
    await files.first().setInputFiles(tone(4, 440, 44100, 2))
  }
  await choose(args[3] ?? harmonic())
  await audition()
  await click('返回复核')
  await button('开始复核').waitFor()
  await page.keyboard.press('Escape')
  await d.waitFor({ state: 'detached' })
  assert.deepEqual(await library(page), before)
  assert.equal(remote, 0)
  assert.deepEqual(errors, [])
  console.log('通过分轨同轨拦截、人声与伴奏切换、等响度盲听、重新打乱、退出及曲库保护。')
}
