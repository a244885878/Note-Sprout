import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { file, backing } from '../phrase/timing.mjs'

const digest = ({ buffer }) => createHash('sha256').update(buffer).digest('hex')
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const dialog = (page) => page.getByRole('dialog').first()
const input = (page) => page.getByRole('textbox', { name: '曲名', exact: true })
const add = async (page, files) => {
  await button(page, '我的曲库').click()
  await button(page, '添加曲子').click()
  await page.locator('input[type=file]').first().setInputFiles(files)
}
const save = async (page) => {
  await button(page, '添加并选用').click()
  await dialog(page).waitFor({ state: 'hidden' })
}
const rows = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open('notesprout.collection')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const store = db.transaction('scores').objectStore('scores')
      const legacy = store.indexNames.contains('name')
      const result = await new Promise((resolve, reject) => {
        const request = store.getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      return { legacy, result }
    } finally {
      db.close()
    }
  })

// 在网页首次加载前预置旧版唯一索引。桌面端使用新建的独立空库。
export function oldLibrary() {
  const open = globalThis.indexedDB.open('notesprout.collection', 1)
  open.onsuccess = () => open.result.close()
  open.onupgradeneeded = () => {
    const scores = open.result.createObjectStore('scores', { keyPath: 'id' })
    scores.createIndex('name', 'name', { unique: true })
    open.result.createObjectStore('audio')
    scores.add({
      id: 'old',
      name: '同名练习',
      raw: '原有歌词',
      revision: 2,
      data: {
        title: '同名练习',
        author: '旧谱',
        format: 'JSON',
        sheet: { bpm: 80, sections: [{ name: '测试', bars: ['C 1-------'] }] },
      },
    })
  }
}

// 暂缓两个标签页的曲库通知，确保都能真实提交。保留 IndexedDB 的事务和判重。
function delayUpdates(page) {
  return page.evaluateHandle(() => {
    const proto = globalThis.BroadcastChannel.prototype
    const send = proto.postMessage
    const pending = []
    proto.postMessage = function (data) {
      if (this.name === 'notesprout.library') pending.push(() => send.call(this, data))
      else send.call(this, data)
    }
    return () => {
      proto.postMessage = send
      for (const notify of pending) notify()
    }
  })
}

export async function duplicates(page, app) {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await button(page, '我的曲库').click()
  const title = await page
    .locator('.song-entry')
    .filter({ hasText: '吉他指弹' })
    .locator('strong')
    .first()
    .innerText()
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'hidden' })
  const sample = (author, bpm = 120) => ({
    ...file,
    buffer: Buffer.from(JSON.stringify({ ...JSON.parse(file.buffer), title, author, bpm })),
  })
  const a = sample('练习甲')
  const b = sample('练习乙')
  assert.equal(a.buffer.length, b.buffer.length)
  if (!app) {
    // 目录谱移走后只剩一条歌词，不能挡住用户重新导入同一文件。
    await page.evaluate(
      (fileKey) =>
        new Promise((resolve, reject) => {
          const open = globalThis.indexedDB.open('notesprout.collection')
          open.onsuccess = () => {
            const tx = open.result.transaction('scores', 'readwrite')
            tx.objectStore('scores').add({ id: 'missing', revision: 2, raw: '旧目录歌词', fileKey })
            tx.oncomplete = () => resolve()
            tx.onabort = () => reject(tx.error)
            open.result.close()
          }
          open.onerror = () => reject(open.error)
        }),
      digest(a),
    )
  }
  const legacy = await rows(page)
  if (!app) assert.equal(legacy.legacy, true)
  for (const f of [a, b]) {
    await add(page, f)
    await input(page).waitFor()
    assert.equal(await input(page).inputValue(), title)
    await input(page).fill('同名练习')
    await save(page)
  }
  await page.reload()
  await add(page, { ...a, name: '改名.json' })
  await button(page, '直接选用').waitFor()
  assert.match(await page.locator('.import-match').innerText(), /同名练习/)
  await button(page, '直接选用').click()
  await dialog(page).waitFor({ state: 'hidden' })
  const after = (await rows(page)).result
  const imported = after.filter((row) => row.fileKey && row.data)
  assert.deepEqual(imported.map((row) => row.fileKey).sort(), [digest(a), digest(b)].sort())
  assert.notEqual(imported[0].id, imported[1].id)
  assert.ok(imported.every((row) => row.data.title === '同名练习'))
  assert.deepEqual(
    after.filter((row) => !row.fileKey || !row.data),
    legacy.result,
  )
  await button(page, '我的曲库').click()
  const first = page.locator('.song-entry').filter({ hasText: '练习甲' })
  await first.getByRole('button', { name: '删除 同名练习' }).click()
  await button(page, '取消').click()
  assert.equal(await first.count(), 1)
  await first.getByRole('button', { name: '删除 同名练习' }).click()
  await button(page, '确认删除').click()
  await first.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'hidden' })
  assert.deepEqual(
    (await rows(page)).result,
    after.filter((row) => !row.data || row.fileKey !== digest(a)),
  )
  await add(page, a)
  await save(page)
  if (app) {
    for (const seconds of [3, 4]) {
      await add(page, [a, backing(seconds)])
      await input(page).waitFor()
      await save(page)
    }
    await add(page, [{ ...a, name: '改名.json' }, backing(3)])
    await page.getByText(/这个文件已保存为/).waitFor()
    assert.equal(await button(page, '添加并选用').isEnabled(), false)
    await button(page, '取消').click()
    assert.equal((await rows(page)).result.length, 4)
  } else {
    const other = await page.context().newPage()
    try {
      await other.goto(page.url())
      other.on('pageerror', (error) => errors.push(error.message))
      const tabs = [page, other]
      const prepareBoth = async (file) => {
        await Promise.all(tabs.map((p) => add(p, file)))
        await Promise.all(tabs.map((p) => input(p).waitFor()))
      }
      // 先收到通知的页面应立即禁用保存按钮。
      await prepareBoth(sample('跨页通知'))
      await save(page)
      await other.getByText(/这个文件已保存为/).waitFor()
      assert.ok(await button(other, '添加并选用').isDisabled())
      await other.reload()
      const simultaneous = sample('并发验收')
      await prepareBoth(simultaneous)
      const resume = await Promise.all(tabs.map(delayUpdates))
      try {
        await Promise.all(tabs.map((p) => button(p, '添加并选用').click()))
        await Promise.any(
          tabs.map((p) =>
            p
              .getByText(/曲库里已有这个文件/)
              .first()
              .waitFor({ timeout: 5000 }),
          ),
        )
      } finally {
        await Promise.all(resume.map((handle) => handle.evaluate((release) => release())))
      }
      assert.equal(
        (await rows(page)).result.filter((row) => row.fileKey === digest(simultaneous)).length,
        1,
      )
    } finally {
      await other.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    '通过同名文件、重命名、刷新、取消、删除、重新导入及' +
      (app ? '不同伴奏配对' : '旧索引和并发保存'),
  )
}
