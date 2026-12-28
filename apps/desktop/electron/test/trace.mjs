import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { openPitch } from './pitch.mjs'
import { library } from './vocals.mjs'

export async function trace(page, app, args) {
  assert.ok(!args.length || args.length === 3, '请依次传入本机谱面、伴奏和人声')
  const errors = []
  let remote = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) remote++
  })
  const d = await openPitch(page, args)
  const button = (name) => d.getByRole('button', { name, exact: true })
  const before = await library(page)
  const start = () => button('核对音高轨迹').click()
  await start()
  await button('取消核对').press('Enter')
  await button('核对音高轨迹').waitFor()
  const t = performance.now()
  await start()
  await button('收起轨迹').or(button('重新核对')).waitFor({ timeout: 80000 })
  assert.ok(await button('收起轨迹').isVisible(), '未能载入打包的音高轨迹')
  const elapsed = Math.round(performance.now() - t)
  await d.getByRole('img', { name: /人声音高随时间变化/ }).waitFor()
  await button('收起轨迹').click()
  assert.equal(await d.getByRole('img', { name: /人声音高随时间变化/ }).count(), 0)
  await button('展开轨迹').click()
  const dir = await app.evaluate(({ app }) => app.getPath('userData'))
  assert.match(basename(dir), /^notesprout-check-/)
  const path = join(dir, 'test-trace.json')
  try {
    await app.evaluate(
      ({ session }, file) =>
        session.defaultSession.once('will-download', (_, item) => item.setSavePath(file)) && true,
      path,
    )
    await button('导出匿名统计').click()
    let text = ''
    for (let i = 0; i < 60 && !text; i++) {
      text = await readFile(path, 'utf8').catch(() => '')
      if (!text) await new Promise((resolve) => setTimeout(resolve, 80))
    }
    const report = JSON.parse(text)
    assert.deepEqual(Object.keys(report).sort(), [
      'frameMs',
      'minConfidence',
      'schema',
      'source',
      'summary',
    ])
    assert.equal(report.source, 'SwiftF0 0.3.0')
    const { summary } = report
    assert.deepEqual(Object.keys(summary).sort(), [
      'close',
      'different',
      'frames',
      'notes',
      'octave',
      'offset',
      'unknown',
      'usable',
    ])
    assert.ok(Object.values(summary).every((v) => Number.isSafeInteger(v) && v >= 0))
    assert.equal(summary.notes, before.rows[0].notes.length)
    assert.equal(
      summary.close + summary.different + summary.octave + summary.unknown,
      summary.notes,
    )
    assert.ok(summary.usable > 0 && summary.usable <= summary.frames)
    if (summary.offset) {
      await button('下一处共同偏移').click()
      await d.getByRole('img', { name: /均偏离原键至少 140 音分/ }).waitFor()
    }
    if (summary.different + summary.octave > 0) {
      await button('下一处分歧').click()
      await d.getByRole('img', { name: /人声音高随时间变化，两路(有差异|相差约八度)/ }).waitFor()
    }
    console.log('通过本地轨迹、取消、重试、分歧定位和匿名导出。毫秒', elapsed, summary)
  } finally {
    await rm(path, { force: true })
  }
  await page.keyboard.press('Escape')
  await d.waitFor({ state: 'detached' })
  assert.deepEqual(await library(page), before)
  assert.equal(remote, 0)
  assert.deepEqual(errors, [])
}
