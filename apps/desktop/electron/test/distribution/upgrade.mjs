import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { withProfile } from '../hidden.mjs'
import { recordSignal } from '../takes/waveExport.mjs'
import { appDir } from '../../distribution/inventory.mjs'
import { sha256 } from '../../distribution/inputs.mjs'
import { version } from '../../version.mjs'

function localBuild(path) {
  const root = appDir(path)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'notesprout-desktop')
  assert.match(pkg.version, /^2\.0\.0-alpha\.\d+$/)
  if (process.platform === 'darwin')
    execFileSync('codesign', ['--verify', '--strict', '--deep', path])
  const binary = join(path, process.platform === 'darwin' ? 'Contents/MacOS/音芽' : '音芽.exe')
  return { executable: binary, version: pkg.version }
}
function raw(dir, id) {
  const path = join(dir, 'Performances', id)
  return ['audio.f32', 'events.jsonl', 'mix.json'].map((name) =>
    sha256(readFileSync(join(path, name))),
  )
}
const list = (page) => page.evaluate(() => globalThis.noteSprout.takes.list())
async function current(page) {
  const api = (name) => page.getByRole('button', { name, exact: true }).first()
  await api('录音与作品').waitFor()
  const selected = await page.evaluate(() => globalThis.localStorage.getItem('notesprout.notation'))
  assert.equal(selected, 'numbered')
  await api('我的曲库').click()
  await api('选择曲目 分轨校验').click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
  await page.locator('[aria-label$="》简谱"]').first().waitFor()
  return (name) => api(name).click()
}
async function setup(page, app, path) {
  const errors = []
  const http = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) http.push(new globalThis.URL(r.url()).protocol)
  })
  await page.context().setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: '录音与作品', exact: true }).waitFor()
  const loaded = await app.evaluate(({ app }) => app.getAppPath())
  assert.equal(realpathSync(loaded), realpathSync(appDir(path)))
  return () => {
    assert.deepEqual(errors, [])
    assert.deepEqual(http, [])
  }
}
async function stats(app) {
  return app.evaluate(({ app }) => {
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
    return load('./audio.node').status()
  })
}
export async function upgrade(previous, candidate) {
  const base = localBuild(previous),
    next = localBuild(candidate)
  assert.equal(next.version, version)
  assert.ok(
    Number(base.version.split('.').at(-1)) <= Number(next.version.split('.').at(-1)),
    '不能用旧构建替换较新的应用',
  )
  await withProfile(async (run, profile) => {
    let saved, hashes, second
    await run(async (page, app) => {
      const done = await setup(page, app, previous)
      assert.deepEqual(await list(page), [])
      const option = page.locator('.notation-choice').getByText('简谱', { exact: true })
      if (await option.isVisible()) await option.click()
      else await page.getByRole('button', { name: '切换到简谱', exact: true }).first().click()
      const { click, dialog } = await recordSignal(page, app, 1230)
      await dialog.getByRole('slider', { name: '人声回放音量' }).press('ArrowLeft')
      await click('保存混音')
      await dialog.getByText('混音已保存').waitFor()
      saved = (await list(page))[0]
      assert.deepEqual(saved.mix.levels, [100, 100, 99])
      hashes = raw(profile, saved.id)
      done()
    }, base)
    await run(async (page, app) => {
      const done = await setup(page, app, candidate)
      const click = await current(page)
      assert.deepEqual(await list(page), [saved])
      assert.deepEqual(raw(profile, saved.id), hashes)
      await click('录音与作品')
      await click('播放录音')
      await page.waitForTimeout(260)
      await click('暂停录音试听')
      await click('导出 WAV')
      await click('保存 WAV')
      await page.getByText('WAV 已保存').waitFor()
      await click('完成')
      await page.getByRole('dialog', { name: '导出混音' }).waitFor({ state: 'detached' })
      await click('开始录音')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      const before = await stats(app)
      await click('播放示范')
      await page.waitForTimeout(980)
      await click('停止示范')
      await click('停止录音')
      await page.getByRole('button', { name: '录音与作品', exact: true }).waitFor()
      const after = await stats(app)
      assert.ok(
        after.backingFrames > before.backingFrames + 26000 && after.started > before.started,
      )
      assert.equal(after.dropped, 0)
      const rows = await list(page)
      assert.equal(rows.length, 2)
      second = rows[0]
      assert.ok(second.band && second.lead && !second.voice)
      assert.deepEqual(raw(profile, saved.id), hashes)
      done()
    }, next)
    await run(async (page, app) => {
      const done = await setup(page, app, previous)
      const click = await current(page)
      assert.deepEqual(await list(page), [second, saved])
      assert.deepEqual(raw(profile, saved.id), hashes)
      await click('录音与作品')
      await click('播放录音')
      await page.waitForTimeout(240)
      await click('暂停录音试听')
      assert.equal(readdirSync(join(profile, 'WaveChecks')).length, 1)
      done()
    }, base)
    console.log(
      '通过离线曲库、伴奏、记谱设置、混音、新旧录音与原始文件核对',
      base.version,
      '→',
      next.version,
      '→',
      base.version,
    )
  })
}
