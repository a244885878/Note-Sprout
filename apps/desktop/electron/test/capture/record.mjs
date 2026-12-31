import assert from 'node:assert/strict'
import { addSinging } from '../singing/singing.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export async function record(page, app) {
  const errors = []
  let remote = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) remote++
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '录音与作品' })
  const list = () => page.evaluate(() => globalThis.noteSprout.takes.list())
  const begin = async () => {
    await click('录音与作品')
    await click('开始录音')
    await dialog.waitFor({ state: 'detached' })
    await button('停止录音').waitFor()
  }
  const end = async () => {
    await click('停止录音')
    await button('录音与作品').waitFor()
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
  const inspect = async (id) =>
    page.evaluate(async (id) => {
      const api = globalThis.noteSprout.takes
      const item = (await api.list()).find((row) => row.id === id)
      let total = 0,
        lead = 0,
        band = 0,
        hash = 0
      for (let i = 0; total < item.frames; i++) {
        const piece = await api.read(id, i)
        if (!piece || piece.lead.length !== piece.band.length) throw Error('分轨缺失')
        total += piece.lead.length / 2
        for (let j = 0; j < piece.lead.length; j++) {
          lead = Math.max(lead, Math.abs(piece.lead[j]))
          band = Math.max(band, Math.abs(piece.band[j]))
          hash =
            (Math.imul(hash, 31) + Math.round((piece.lead[j] + 0.37 * piece.band[j]) * 1e7)) | 0
        }
      }
      return { total, lead, band, hash }
    }, id)
  await page.evaluate(() => {
    globalThis.micCalls = 0
    globalThis.navigator.mediaDevices.getUserMedia = async () => {
      globalThis.micCalls++
      throw new Error('演奏录音不能请求麦克风')
    }
  })
  assert.deepEqual(await list(), [])
  await addSinging(page)
  await click('弹唱编配')
  await page
    .getByRole('dialog', { name: '弹唱编配' })
    .getByText(/合奏 ·/)
    .waitFor({ timeout: 12000 })
  await click('在演奏室启用')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await begin()
  await page.keyboard.down('q')
  await page.keyboard.down('Space')
  await sleep(100)
  await page.keyboard.up('q')
  await sleep(160)
  await page.keyboard.up('Space')
  await click('跟谱练习')
  await page.locator('[data-midi="60"][aria-current="step"]').waitFor()
  await page.keyboard.press('w', { delay: 120 })
  await sleep(360)
  await page.keyboard.press('q', { delay: 270 })
  await click('结束练习')
  await click('播放示范')
  await sleep(430)
  await click('暂停示范')
  await sleep(390)
  await click('继续示范')
  await click('速度 1 倍')
  await page.getByText('半速', { exact: true }).first().click()
  await button('速度 0.5 倍').waitFor()
  await sleep(470)
  await click('停止示范')
  await end()
  const [take] = await list()
  assert.equal(take.reason, 'saved')
  assert.ok(
    take.keys >= 3 && take.pedals >= 1 && take.pauses >= 1 && take.speeds >= 1,
    JSON.stringify(take),
  )
  const pcm = await inspect(take.id)
  assert.ok(pcm.total === take.frames && pcm.lead > 0 && pcm.band > 0 && pcm.hash !== 0)
  assert.equal(await page.evaluate(() => globalThis.micCalls), 0)
  await page.reload()
  await button('录音与作品').waitFor()
  assert.deepEqual(await inspect(take.id), pcm)
  await click('录音与作品')
  await click('播放录音')
  await button('暂停录音试听').waitFor()
  await click('单听伴奏')
  assert.equal(await button('单听伴奏').getAttribute('aria-pressed'), 'true')
  await click('单听乐器')
  await dialog.getByRole('slider', { name: '乐器回放音量' }).press('Home')
  await dialog.getByRole('slider', { name: '乐器回放音量' }).press('End')
  await click('单听乐器')
  await click('暂停录音试听')
  const seek = dialog.getByRole('slider', { name: '录音进度' })
  assert.ok(Number(await seek.getAttribute('aria-valuenow')) > 0)
  await seek.press('Home')
  await click('播放录音')
  await sleep(2250)
  await click('暂停录音试听')
  assert.ok(Number(await seek.getAttribute('aria-valuenow')) > 2)
  await click('删除这次录音')
  await click('取消')
  await page.locator('.ant-modal-confirm').waitFor({ state: 'detached' })
  assert.equal((await list()).length, 1)
  await close()
  await begin()
  await page.keyboard.press('q', { delay: 115 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))
  await button('录音与作品').waitFor()
  const [second] = await list()
  assert.equal(second.reason, 'interrupted')
  assert.ok(second.frames > 0)
  await begin()
  await click('木吉他')
  await page.getByRole('dialog', { name: '木吉他' }).waitFor()
  await page.keyboard.press('k')
  await sleep(300)
  await click('停止录音')
  await button('停止录音').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  const [third] = await list()
  assert.ok(third.lead && third.reason === 'saved')
  await click('录音与作品')
  for (let i = 2; i >= 0; i--) {
    await click('删除这次录音')
    await click('删除录音')
    await page.locator('.ant-modal-confirm').waitFor({ state: 'detached' })
    assert.equal((await list()).length, i)
  }
  await close()
  assert.deepEqual(errors, [])
  assert.equal(remote, 0)
  console.log(
    '通过免开麦录音、错键等待、暂停变速、分轨重开、试听定位、失焦保存、吉他与删除',
    take.frames,
    take.keys,
    take.pedals,
  )
}
