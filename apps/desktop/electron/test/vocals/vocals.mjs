import assert from 'node:assert/strict'
import { backing, file, lyric } from '../phrase/timing.mjs'

export function example() {
  const data = JSON.parse(file.buffer)
  data.title = '交界验收'
  data.phrasing = [
    [0, 450, 69, 74],
    [450, 900, 69, 80],
    [900, 1400, 69, 76],
    [1400, 1900, 69, 76],
  ]
  return { ...file, buffer: Buffer.from(JSON.stringify(data)) }
}

export function tone(seconds = 4, frequency = 440, rate = 22050, channels = 1) {
  const bytes = Buffer.alloc(44 + seconds * rate * 2 * channels)
  backing().buffer.copy(bytes, 0, 0, 44)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.writeUInt16LE(channels, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2 * channels, 28)
  bytes.writeUInt16LE(2 * channels, 32)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  for (let i = 0; i < seconds * rate * channels; i++)
    bytes.writeInt16LE(
      Math.round(7000 * Math.sin((2 * Math.PI * frequency * Math.floor(i / channels)) / rate)),
      44 + 2 * i,
    )
  return { name: 'voice.wav', mimeType: 'audio/wav', buffer: bytes }
}

export async function library(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open('notesprout.collection', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['scores', 'audio'])
          const rows = tx.objectStore('scores').getAll()
          const keys = tx.objectStore('audio').getAllKeys()
          tx.onabort = () => reject(tx.error)
          tx.oncomplete = () => {
            db.close()
            resolve({
              rows: rows.result.map(({ id, revision, raw, aligned, data }) => ({
                id,
                revision,
                raw,
                aligned,
                title: data?.title,
                notes: data?.sheet.phrasing,
                sections: data?.sheet.sections,
                backing: data?.backing,
              })),
              keys: keys.result,
            })
          }
        }
      }),
  )
}

export async function enter(page, paths = []) {
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('我的曲库')
  await click('添加曲子')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(paths.length ? paths.slice(0, 2) : [example(), backing(), lyric])
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('交界验收')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await click('我的曲库')
  await click('人声复核')
  const dialog = page.getByRole('dialog', { name: '人声复核' })
  await dialog.waitFor()
  return dialog
}

export async function vocals(page, args) {
  assert.ok(!args.length || args.length === 3, '请依次传入本机谱面、伴奏和人声')
  const errors = []
  let remote = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) remote++
  })
  const dialog = await enter(page, args)
  const {
    rows: [original],
  } = await library(page)
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const choose = (file) => dialog.locator('input[type=file]').setInputFiles(file)
  const label = (text) => dialog.getByText(text, { exact: true })
  const close = async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  assert.ok(await button('开始复核').isDisabled())
  if (!args.length) {
    await choose({ ...tone(), buffer: Buffer.alloc(80) })
    await click('开始复核')
    await dialog.getByText(/PCM16 WAV/).waitFor()
    await choose(tone(2))
    await click('开始复核')
    await dialog.getByText(/时长不符/).waitFor()
    await choose(tone(4, 0))
    await click('开始复核')
    await dialog.getByText(/未发现可调整/).waitFor()
    await click('清除人声')
    assert.ok(await button('开始复核').isDisabled())
    await choose(tone(4, 440, 44100, 2))
    await click('开始复核')
    await button('重新选曲').waitFor()
    await click('重新选曲')
  }
  await choose(args[2] ?? tone())
  await click('开始复核')
  const selected = dialog.getByRole('checkbox', { name: '采用此处调整' })
  await selected.waitFor()
  assert.ok(await button('另存修订').isDisabled())
  assert.ok(await button('上一处').isDisabled())
  const total = await dialog.getByText(/^1 \/ \d+ 处$/).innerText()
  await click('播放复核试听')
  await button('暂停复核试听').waitFor()
  const band = dialog.getByRole('switch', { name: '复核加入伴奏' })
  await band.click()
  await dialog
    .getByRole('radiogroup', { name: '复核试听' })
    .getByText('人声', { exact: true })
    .click()
  assert.ok(await band.isDisabled())
  await dialog
    .getByRole('radiogroup', { name: '复核试听' })
    .getByText('建议', { exact: true })
    .click()
  assert.equal(await band.getAttribute('aria-checked'), 'true')
  await click('暂停复核试听')
  await click('重播')
  await click('下一处')
  await button('播放复核试听').waitFor()
  await click('上一处')
  await selected.check()
  await label('同键连击').click()
  await label('已选').click()
  await label('1 / 1 处').waitFor()
  await click('重新选曲')
  await page.getByRole('button', { name: '继续复核' }).click()
  await click('另存修订')
  await click('返回复核')
  assert.ok(await selected.isChecked())
  await click('另存修订')
  const title = dialog.getByRole('textbox', { name: '副本曲名' })
  await title.fill(original.title)
  if (args.length) await dialog.getByRole('checkbox', { name: /副本保留/ }).uncheck()
  await click('保存副本')
  await dialog.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByRole('button', { name: '我的曲库' }).click()
  const sameTitle = page.getByRole('button', { name: '选择曲目 ' + original.title, exact: true })
  await sameTitle.nth(1).waitFor()
  assert.equal(await sameTitle.count(), 2)
  const { rows, keys } = await library(page)
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.find((r) => r.id === original.id),
    original,
  )
  const copy = rows.find((r) => r.id !== original.id)
  assert.equal(copy.title, original.title)
  assert.deepEqual(copy.sections, original.sections)
  assert.equal(copy.raw, original.raw)
  assert.equal(copy.aligned, original.aligned)
  assert.equal(copy.backing, !args.length)
  assert.deepEqual(
    keys,
    ['backing:' + original.id, ...(args.length ? [] : ['backing:' + copy.id])].sort(),
  )
  const changed = copy.notes.flatMap(([on, off, key, v], i) => {
    const n = original.notes[i]
    assert.equal(key, n[2])
    assert.equal(v, n[3])
    return [...(on !== n[0] ? [i] : []), ...(off !== n[1] ? [i + 1] : [])]
  })
  assert.equal(new Set(changed).size, 1)
  if (!args.length) {
    assert.deepEqual(changed, [1])
    assert.equal(copy.notes[0][1], 443)
  }
  await page.getByRole('button', { name: '人声复核' }).click()
  await button('开始复核').waitFor()
  await close()
  assert.equal(remote, 0)
  assert.deepEqual(errors, [])
  console.log(
    '通过人声复核、三轨试听、筛选、同名独立副本、原谱保护和退出。候选',
    total,
    '保留伴奏',
    copy.backing,
  )
}
