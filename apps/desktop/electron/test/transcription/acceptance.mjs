import assert from 'node:assert/strict'
import { separate, slice } from '../library/separate.mjs'
import { withCandidate } from './candidate.mjs'

async function snapshot(page) {
  return page.evaluate(async () => {
    const read = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await read(globalThis.indexedDB.open('notesprout.collection', 1))
    try {
      const tx = db.transaction(['scores', 'audio'])
      const [records, keys] = await Promise.all([
        read(tx.objectStore('scores').getAll()),
        read(tx.objectStore('audio').getAllKeys()),
      ])
      return {
        keys,
        scores: records.map(({ data, id, fileKey }) => ({
          id,
          fileKey,
          title: data?.title,
          melody: data?.sheet?.melodyVersion,
          nativeKey: data?.sheet?.nativeKey,
          notes: data?.sheet?.phrasing?.length,
          curves: data?.sheet?.expression?.length,
        })),
      }
    } finally {
      db.close()
    }
  })
}

async function retry(run, args) {
  const file = slice(args)
  const errors = []
  let remote = 0
  function watch(page) {
    page.on('request', (request) => {
      if (/^https?:/i.test(request.url())) remote++
    })
    page.on('pageerror', (e) => errors.push(e.message))
  }
  let saved
  await run(async (page) => {
    watch(page)
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    await button('我的曲库').click()
    await button('添加曲子').click()
    await page.getByText('人声分轨', { exact: true }).click()
    const blank = await snapshot(page)
    assert.equal(blank.scores.length, 0)
    // 仅在空白验收曲库模拟一次模型读取失败。随后取消一次重试，最后完整执行，
    // 统计分轨次数，确保三次复核都未覆盖原文件或复用上一轮的定谱结果。
    await page.evaluate(() => {
      const Worker = globalThis.Worker
      const counts = (globalThis.trialCounts = {
        separations: 0,
        drafts: 0,
        channels: 0,
        decodes: 0,
        stopped: 0,
      })
      globalThis.Worker = class extends Worker {
        postMessage(input, ...args) {
          if (input?.left && input?.right && input?.mode) counts.separations++
          if (input?.voice && input?.harmony && input?.bass) counts.drafts++
          if (input?.recording?.vocal && input?.recording?.mix) counts.decodes++
          if (input?.base && input.pcm instanceof Int16Array && !input.notes && !input.side) {
            counts.channels++
            this.measuring = true
            if (counts.channels === 1) {
              globalThis.queueMicrotask(() =>
                this.dispatchEvent(new globalThis.MessageEvent('message', { data: null })),
              )
              return
            }
          }
          return super.postMessage(input, ...args)
        }
        terminate() {
          if (this.measuring) counts.stopped++
          return super.terminate()
        }
      }
    })
    await page.locator('input[type=file]').first().setInputFiles(file)
    await page.getByText(/旋律复核未完成/).waitFor({ timeout: 1800000 })
    await button('重试复核').waitFor()
    assert.deepEqual(await snapshot(page), blank)
    await button('重试复核').click()
    await page.waitForFunction(() => globalThis.trialCounts.channels >= 4, null, { timeout: 60000 })
    await button('取消复核').press('Enter')
    await page.getByText(/已取消复核/).waitFor()
    assert.equal(await page.evaluate(() => globalThis.trialCounts.stopped), 4)
    assert.deepEqual(await snapshot(page), blank)
    await button('重试复核').click()
    await page.locator('.review-fallback').waitFor({ state: 'detached', timeout: 540000 })
    assert.deepEqual(await page.evaluate(() => globalThis.trialCounts), {
      separations: 1,
      drafts: 1,
      channels: 6,
      decodes: 1,
      stopped: 6,
    })
    await page.getByRole('textbox', { name: '曲名', exact: true }).fill('双路重试验收')
    await button('添加并选用').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 45000 })
    saved = await snapshot(page)
    assert.equal(saved.scores.length, 1)
    assert.ok(saved.keys.length >= 2)
    const row = saved.scores[0]
    assert.equal(row.melody, 5)
    assert.equal(row.title, '双路重试验收')
    assert.ok(row.notes > 0 && row.notes === row.curves)
    assert.match(row.nativeKey, /^[0-9a-f]{64}$/)
    assert.match(row.fileKey, /^[0-9a-f]{64}$/)
    assert.notEqual(row.nativeKey, row.fileKey)
  })
  await run(async (page) => {
    watch(page)
    await page.getByRole('button', { name: '我的曲库', exact: true }).click()
    const entry = page.getByRole('button', { name: '选择曲目 双路重试验收', exact: true })
    await entry.waitFor()
    await entry.click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.deepEqual(await snapshot(page), saved)
  })
  assert.equal(remote, 0)
  assert.deepEqual(errors, [])
  console.log('已验证单路失败回退、复核取消、复用分轨重试、保存和进程重开')
}

const args = process.argv.slice(2)
await withCandidate(async (profile) => {
  await profile((run) =>
    run(async (page, app) => {
      // 独立验证首次成功时根本没有依赖旧草谱。原生示范流程会重载页面。
      await page.evaluate(() => {
        const Worker = globalThis.Worker
        globalThis.Worker = class extends Worker {
          postMessage(input, ...args) {
            if (input?.voice && input?.bass && input?.harmony)
              globalThis.sessionStorage.setItem('old-draft', 'requested')
            if (input?.stems?.rhythm && input?.recording?.mix && input?.recording?.vocal)
              globalThis.sessionStorage.setItem('direct-score', 'requested')
            return super.postMessage(input, ...args)
          }
        }
      })
      await separate(page, app, args, 5)
      const paths = await page.evaluate(() =>
        ['old-draft', 'direct-score'].map((key) => globalThis.sessionStorage.getItem(key)),
      )
      assert.deepEqual(paths, [null, 'requested'], '成功的主唱路径仍启用了旧草谱')
    }),
  )
  await profile((run) => retry(run, args))
})
