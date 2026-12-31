import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { addSignal } from '../capture/media.mjs'
import { fakeInput } from '../capture/microphone.mjs'
import { parseWave } from './wav.mjs'

export async function recordSignal(page, app, ms = 1620) {
  assert.ok(await app.evaluate(() => process.argv.includes('--background')))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '录音与作品' })
  await addSignal(page)
  await fakeInput(page)
  await page.evaluate(() => {
    globalThis.simulation.mode = 'live'
  })
  await click('录音与作品')
  await dialog.getByRole('checkbox', { name: '同时录人声' }).check()
  await click('开始录音')
  await dialog.waitFor({ state: 'detached' })
  await button('停止录音').waitFor()
  await click('播放示范')
  await page.waitForTimeout(ms)
  await click('停止示范')
  await click('停止录音')
  await button('录音与作品').waitFor()
  await page.evaluate(() => Promise.all(globalThis.simulation.contexts.map((c) => c.close())))
  const work = await page.evaluate(async () => (await globalThis.noteSprout.takes.list())[0])
  assert.ok(work.lead && work.band && work.voice && !work.missingMedia)
  await click('录音与作品')
  await button('播放录音').waitFor()
  const dir = join(await app.evaluate(({ app }) => app.getPath('userData')), 'WaveChecks')
  return { dialog, work, click, button, dir }
}

export async function waveExport(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const { dialog, work, click, button, dir } = await recordSignal(page, app)
  const exportBox = page.getByRole('dialog', { name: '导出混音' })
  await click('单听人声')
  await click('导出 WAV')
  for (const track of ['乐器', '伴奏', '人声'])
    assert.ok((await exportBox.innerText()).includes(track + ' 100%'))
  await click('返回')
  await exportBox.waitFor({ state: 'detached' })
  await click('单听人声')
  for (const track of ['乐器', '伴奏', '人声'])
    await dialog.getByRole('slider', { name: track + '回放音量' }).press('Home')
  await click('导出 WAV')
  assert.ok(await button('保存 WAV').isDisabled())
  await click('返回')
  await exportBox.waitFor({ state: 'detached' })
  await dialog.getByRole('slider', { name: '人声回放音量' }).press('End')
  await click('导出 WAV')
  await click('保存 WAV')
  await exportBox.getByText('WAV 已保存').waitFor({ timeout: 12000 })
  const names = await readdir(dir)
  assert.equal(names.length, 1)
  assert.match(names[0], /\.wav$/)
  const bytes = await readFile(join(dir, names[0]))
  const n = parseWave(bytes)
  assert.equal(n, Math.round((work.frames * 147) / 160))
  const stats = await page.evaluate(async (value) => {
    const offline = new globalThis.OfflineAudioContext(2, 1, 44100)
    const wave = await offline.decodeAudioData(
      Uint8Array.from(globalThis.atob(value), (s) => s.charCodeAt(0)).buffer,
    )
    const a = wave.getChannelData(0),
      b = wave.getChannelData(1)
    let peak = 0,
      delta = 0,
      crossings = 0
    for (let i = 11025; i < 33075; i++) {
      peak = Math.max(peak, Math.abs(a[i]))
      delta = Math.max(delta, Math.abs(a[i] - b[i]))
      if (a[i] < 0 && a[i + 1] >= 0) crossings++
    }
    return [wave.sampleRate, wave.length, wave.numberOfChannels, peak, delta, crossings * 2]
  }, bytes.toString('base64'))
  assert.deepEqual(stats.slice(0, 3), [44100, n, 2])
  assert.ok(
    stats[3] > 0.05 && stats[3] < 0.07 && stats[4] < 0.0001 && Math.abs(stats[5] - 720) < 5,
    JSON.stringify(stats),
  )
  await click('完成')
  await exportBox.waitFor({ state: 'detached' })
  const results = await page.evaluate(async (id) => {
    const api = globalThis.noteSprout.takes
    const save = async (levels) => (await api.saveWave({ id, levels })).status
    const bad = await save([-1, 1, 1])
    const silent = await save([0, 0, 0])
    const task = save([100, 100, 100])
    const second = save([100, 100, 100])
    api.cancelWave()
    return [bad, silent, await task, await second]
  }, work.id)
  assert.deepEqual(results, ['failed', 'silent', 'cancelled', 'failed'])
  assert.deepEqual(await readdir(dir), names)
  assert.deepEqual(
    await page.evaluate(async () => (await globalThis.noteSprout.takes.list())[0]),
    work,
  )
  assert.deepEqual(errors, [])
  console.log(
    '通过后台导出、三轨音量、单听隔离、Chromium 解码、并发拒绝、取消及原始作品保护',
    stats,
  )
}
