import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { version } from '../../version.mjs'

export async function checkResults(page, app, dialog) {
  const label = dialog.getByText('本轮听评记录（3）')
  await label.click()
  await dialog.getByText(/其中 1 次评分/).waitFor()
  await dialog.getByText(/曲目 1《窗台上的芽》/).waitFor()
  const profile = await app.evaluate(({ app }) => app.getPath('userData'))
  assert.match(basename(profile), /^notesprout-check-/)
  const path = join(profile, 'test-results.json')
  try {
    // 只在隔离的用户目录接收下载，避免保存窗口及系统下载目录残留。
    await app.evaluate(({ session }, path) => {
      session.defaultSession.once('will-download', (_, item) => item.setSavePath(path))
    }, path)
    await dialog.getByRole('button', { name: '导出听评记录', exact: true }).click()
    let raw
    for (let i = 0; i < 50; i++) {
      raw = await readFile(path, 'utf8').catch(() => undefined)
      if (raw) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.ok(raw, '未收到本轮听评结果')
    const { records, summary, version: build } = JSON.parse(raw)
    assert.equal(build, version)
    assert.equal(records.length, 3)
    assert.equal(summary.length, 3)
    assert.equal(records[0].focus, '力度变化')
    assert.equal(records[0].song, 1)
    assert.equal(records[0].referenceScore, 7.5)
    assert.equal(records[1].subject, 'resonance')
    assert.equal(records[2].versionB, records[2][records[2].winner])
    assert.doesNotMatch(raw, /窗台上的芽|\.wav|\.flac|localId|lyrics|events|pcm/i)
  } finally {
    await rm(path, { force: true })
  }
  const clear = dialog.getByRole('button', { name: '清空记录' })
  await clear.click()
  await page.getByRole('button', { name: '取消', exact: true }).last().click()
  await label.waitFor()
  await clear.click()
  await page.getByRole('button', { name: '确认清空' }).click()
  await label.waitFor({ state: 'detached' })
  console.log('通过：评分与揭晓、自动分组、匿名导出、取消与清空')
}
