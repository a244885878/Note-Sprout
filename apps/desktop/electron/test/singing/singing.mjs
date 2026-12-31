import assert from 'node:assert/strict'
import { backing, file } from '../phrase/timing.mjs'
import { library } from '../vocals/vocals.mjs'

export function bars() {
  const data = JSON.parse(file.buffer)
  const [a, b] = data.sections[0].bars
  data.sections = [
    { name: '前奏', bars: [a, b] },
    { name: '主歌', bars: [a, b] },
    { name: '副歌', bars: [a, b], chorus: true },
  ]
  return { ...file, buffer: Buffer.from(JSON.stringify(data)) }
}

export async function addSinging(page, files = []) {
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('我的曲库')
  await click('添加曲子')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(files.length ? files : [bars()])
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('弹唱验收')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}

export async function singing(page, app, files) {
  const errors = []
  let remote = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) remote++
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '弹唱编配', exact: true })
  const ready = () => dialog.getByText(/合奏 ·/).waitFor({ timeout: 12000 })
  const opening = async () => {
    await click('弹唱编配')
    await ready()
  }
  assert.equal(await button('弹唱编配').count(), 0)
  await addSinging(page, files)
  const before = await library(page)
  await opening()
  await dialog.getByText('前奏', { exact: true }).first().waitFor()
  assert.equal(await dialog.locator('.singing-pulses i').count(), 16)
  const volume = dialog.getByRole('slider', { name: '低音音量' })
  await volume.press('Home')
  assert.equal(await volume.getAttribute('aria-valuenow'), '0')
  await click('播放弹唱试听')
  await button('暂停弹唱试听').waitFor()
  await dialog.locator('.singing-pulses [data-active=true]').first().waitFor()
  for (const name of ['弹唱谱', '和弦', '低音', '节奏']) {
    const target = button('单听' + name)
    await target.click()
    assert.equal(await target.getAttribute('aria-pressed'), 'true')
    assert.ok(await volume.isDisabled())
  }
  await click('单听节奏')
  assert.equal(await volume.getAttribute('aria-valuenow'), '0')
  await click('重置音量')
  assert.equal(await volume.getAttribute('aria-valuenow'), '76')
  await click('重播弹唱试听')
  await button('暂停弹唱试听').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
  await button('播放弹唱试听').waitFor()
  await click('往后两小节')
  await click('往前两小节')
  await ready()
  const field = dialog.getByRole('spinbutton', { name: '弹唱起始小节' })
  await field.fill('2')
  await field.press('Enter')
  await ready()
  assert.equal(await field.inputValue(), '2')
  await dialog.getByRole('combobox', { name: '弹唱段落' }).click()
  const entries = page.locator('.ant-select-item-option-content')
  const chorus = entries.filter({ hasText: '副歌' })
  if (!files.length || (await chorus.count())) await chorus.first().click()
  else await entries.nth(1).click()
  await ready()
  assert.ok(Number(await field.inputValue()) > 2)
  await click('播放弹唱试听')
  await button('暂停弹唱试听').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await click('弹唱编配')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await opening()
  await click('播放弹唱试听')
  await button('暂停弹唱试听').waitFor()
  await button('播放弹唱试听').waitFor({ timeout: 15000 })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await library(page), before)
  assert.equal(
    await app.evaluate(
      ({ app }) => app.getAppMetrics().filter((m) => m.name === '音芽片段试听').length,
    ),
    0,
  )
  assert.equal(remote, 0)
  assert.deepEqual(errors, [])
  console.log('通过弹唱段落、四路单听、混音、失焦暂停、重新选段和退出清理。')
}

// 先有两小节留白、两小节独奏，最后才进低音。当前片段的单听
// 和全曲的音量、启用状态应分别判断。
export async function sparseSinging(page) {
  const sheet = JSON.parse(bars().buffer)
  const rest = Array(8).fill(0)
  const line = sheet.sections.flatMap((s) => s.bars)
  sheet.sections = [
    {
      name: '分轨',
      bars: line.map((_, i) => ({
        symbol: 'C',
        pitches: [60, null, null, null, null, null, null, null],
        strengths: [64],
        strum: i < 2 ? rest : [60, -1, -1, -1, -1, -1, -1, -1],
        pattern: i < 2 ? rest : [60, 0, 0, 0, 0, 0, 0, 0],
      })),
    },
  ]
  sheet.accompanimentVersion = 1
  sheet.accompaniment = {
    bpm: 120,
    symbols: line.map(() => 'C'),
    hand: [2, 3, 4, 5].map((i) => [i * 8, i * 2000, 60]),
    chord: [],
    beat: [],
    bass: [[8500, 450, 40, 68]],
  }
  await addSinging(page, [{ ...file, buffer: Buffer.from(JSON.stringify(sheet)) }, backing(12)])
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('弹唱编配')
  const dialog = page.getByRole('dialog', { name: '弹唱编配' })
  const ready = () => dialog.getByText(/合奏 ·/).waitFor({ timeout: 11000 })
  await ready()
  const field = dialog.getByRole('spinbutton', { name: '弹唱起始小节' })
  const bass = dialog.getByRole('slider', { name: '低音音量' })
  const single = dialog.getByRole('button', { name: '单听低音' })
  const install = dialog.getByRole('button', { name: '在演奏室启用' })
  assert.equal(await field.inputValue(), '3')
  assert.ok(await single.isDisabled())
  assert.ok(await bass.isEnabled())
  assert.ok(await dialog.getByRole('slider', { name: '节奏音量' }).isDisabled())
  assert.ok(await install.isEnabled())
  await bass.press('Home')
  assert.ok(await install.isDisabled())
  await click('重置音量')
  await click('往后两小节')
  await ready()
  assert.equal(await field.inputValue(), '5')
  await single.click()
  assert.equal(await single.getAttribute('aria-pressed'), 'true')
  await click('播放弹唱试听')
  await dialog.getByRole('button', { name: '暂停弹唱试听' }).waitFor()
  await page.mouse.move(5, 5)
  await page.getByRole('tooltip').first().waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  console.log('通过起始留白、片段单听与全曲声部启用。')
}
