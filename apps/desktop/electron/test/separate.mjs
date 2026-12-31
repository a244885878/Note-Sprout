import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'

// 可选的本机验收。截取在内存中完成，不把原始路径或音频写入项目。
function slice([path, start = '0', seconds = '20']) {
  const from = Number(start),
    length = Number(seconds)
  assert.ok(path && statSync(path).size <= 44 + 360 * 88200, '请传入六分钟以内的本机原录音')
  const data = readFileSync(path)
  assert.ok(
    data.toString('ascii', 0, 4) === 'RIFF' &&
      data.toString('ascii', 8, 16) === 'WAVEfmt ' &&
      data.readUInt16LE(20) === 1 &&
      data.readUInt16LE(22) === 2 &&
      data.readUInt32LE(24) === 22050 &&
      data.readUInt16LE(34) === 16 &&
      data.toString('ascii', 36, 40) === 'data' &&
      data.readUInt32LE(40) === data.length - 44,
    '请使用标准双声道 22.05 kHz PCM16 WAV',
  )
  assert.ok(
    Number.isInteger(from) &&
      Number.isInteger(length) &&
      from >= 0 &&
      length > 0 &&
      (from + length) * 88200 <= data.length - 44,
    '请核对起点与时长',
  )
  const begin = 44 + from * 88200,
    size = length * 88200
  const buffer = Buffer.concat([data.subarray(0, 44), data.subarray(begin, begin + size)])
  buffer.writeUInt32LE(36 + size, 4)
  buffer.writeUInt32LE(size, 40)
  return { name: '本机人声验收.wav', mimeType: 'audio/wav', buffer }
}

export async function separate(page, app, args) {
  const file = slice(args)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const stats = () =>
    app.evaluate(({ app }) => {
      const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
      return load('./audio.node').status()
    })
  const upload = () => page.locator('input[type=file]').first().setInputFiles(file)
  const errors = []
  let remote = 0,
    web = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) remote++
    if (/\/Enhance-.*\.wasm/.test(request.url())) web++
  })
  await click('我的曲库')
  await click('添加曲子')
  await page.getByText('人声分轨', { exact: true }).click()
  await upload()
  await page.getByText('正在本机分离声部', { exact: true }).waitFor({ timeout: 30000 })
  await click('取消读取')
  await page.locator('.analyzing').waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('textbox', { name: '曲名', exact: true }).count(), 0)
  const start = performance.now()
  await upload()
  const field = page.getByRole('textbox', { name: '曲名', exact: true })
  await field.or(page.locator('.ant-alert')).first().waitFor({ timeout: 1800000 })
  assert.ok(await field.isVisible(), '分轨或识谱未能完成')
  await page.getByText(/已分离人声和伴奏/).waitFor()
  const elapsed = performance.now() - start
  await field.fill('分轨复核验收')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.reload()
  await click('我的曲库')
  await click('选择曲目 分轨复核验收')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
  const info = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open('notesprout.collection', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const request = db.transaction('scores').objectStore('scores').getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const sheet = request.result.find((item) => item.data?.title === '分轨复核验收')?.data
              ?.sheet
            db.close()
            resolve([
              sheet?.nativeVersion,
              sheet?.performanceVersion,
              sheet?.phrasing?.length,
              sheet?.melodyVersion,
              sheet?.expression?.length,
            ])
          }
        }
      }),
  )
  assert.ok(info[0] === 1 && info[1] === 6 && info[2] > 0, '未保存完整复核结果')
  assert.ok(info[3] === 1 && info[4] === info[2], '人声谱与实际落键没有一起复核')
  const before = await stats()
  await click('播放示范')
  await button('暂停示范').waitFor()
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const after = await stats()
  await click('停止示范')
  assert.equal(after.muted, 1)
  assert.equal(after.dropped, 0)
  assert.ok(after.backingFrames - before.backingFrames > 24000, '原速伴奏未恢复')
  await click('我的曲库')
  await click('人声复核')
  await page.getByText('使用本机原录音和伴奏恢复人声').waitFor()
  await click('开始复核')
  await button('重新选曲')
    .or(page.getByText(/未发现可调整/))
    .waitFor({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '人声复核' }).waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(remote, 0, '存在外部请求')
  assert.equal(web, 0, '意外回退至网页复核')
  assert.deepEqual(errors, [])
  console.log(
    '通过：分轨取消、重新分析、本机复核、保存重载、静音示范。音符数与耗时毫秒',
    info[2],
    Math.round(elapsed),
  )
}
