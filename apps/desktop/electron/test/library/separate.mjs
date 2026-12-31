import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'

// 可选的本机验收。截取在内存中完成，不把原始路径或音频写入项目。
export function slice([path, start = '0', seconds = '20']) {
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

// 读回的是落键前的原生指令，另用原生引擎的实际计数检查是否全部执行。
// 只观察选段的本次示范，不把后面人声复核的试听混进来。
async function playDemo(app, button, seconds) {
  const capture = await app.evaluateHandle(({ ipcMain }) => {
    const strikes = [],
      backing = []
    function observe(_, command) {
      if (command.type === 'backing') backing.push(command)
      if (command.type === 'strike') {
        const { at, duration, midi, manual, velocity } = command.note
        strikes.push({ at, duration, midi, manual, velocity })
      }
    }
    ipcMain.on('studio:command', observe)
    return { strikes, backing, stop: () => ipcMain.off('studio:command', observe) }
  })
  try {
    await button('播放示范').click()
    const pause = button('暂停示范')
    await pause.waitFor()
    await pause.waitFor({ state: 'hidden', timeout: seconds * 1000 + 15000 })
    return await capture.evaluate(({ strikes, backing }) => ({ strikes, backing }))
  } finally {
    await capture.evaluate((trace) => {
      trace.stop()
    })
    await capture.dispose()
  }
}

function verifyDemo(notes, { strikes, backing }) {
  assert.equal(backing.length, 1, '示范没有连续使用同一条伴奏')
  const band = backing[0]
  assert.ok(band.vocalDemo && band.from === 0, '未从头演奏乐队主旋律')
  assert.equal(strikes.length, notes.length, '示范落键数与复核谱不同')
  // 相邻两音可以共用一次交界调整。同音、休止、开头和收尾必须保持原位。
  const ms = (time) => Math.round((time - band.at) * 1000)
  let previous = 0
  for (const [i, { at, duration, midi, manual, velocity }] of strikes.entries()) {
    const [start, end, key] = notes[i]
    assert.ok(
      !manual && velocity > 0 && duration > 0 && midi === key,
      '第 ' + (i + 1) + ' 次落键错误',
    )
    const shift = ms(at) - start
    const prev = notes[i - 1]
    const shared = prev && prev[1] === start && prev[2] !== key
    const limit = shared ? Math.min(45, 0.22 * Math.min(start - prev[0], end - start)) : 0
    assert.ok(
      shift === previous && Math.abs(shift) <= limit,
      '第 ' + (i + 1) + ' 次落键的交界或休止时间异常',
    )
    previous = ms(at + duration) - end
  }
  assert.ok(previous === 0, '示范末音没有在谱面指定的时间结束')
}

export async function separate(page, app, args, expectedMelody = 4) {
  const file = slice(args)
  const seconds = (file.buffer.length - 44) / 88200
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
  await button('选择曲目 分轨复核验收').waitFor()
  assert.equal(await button('重新识别 分轨复核验收').count(), 0, '本版复核结果被当成旧谱')
  await click('选择曲目 分轨复核验收')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
  const { native, performanceVersion, notes, melody, curves } = await page.evaluate(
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
            resolve({
              native: sheet?.nativeVersion,
              performanceVersion: sheet?.performanceVersion,
              notes: sheet?.phrasing,
              melody: sheet?.melodyVersion,
              curves: sheet?.expression?.length,
            })
          }
        }
      }),
  )
  assert.ok(native === 1 && performanceVersion === 6 && notes?.length, '未保存完整复核结果')
  assert.ok(melody === expectedMelody && curves === notes.length, '人声谱与表情没有一起复核')
  const before = await stats()
  const demo = await playDemo(app, button, seconds)
  const after = await stats()
  verifyDemo(notes, demo)
  assert.equal(after.started - before.started, notes.length, '原生引擎实际触发数与复核谱不同')
  assert.equal(after.muted, 1)
  assert.equal(after.dropped, 0)
  const played = (after.backingFrames - before.backingFrames) / 48000
  assert.ok(Math.abs(played - seconds) <= 0.1, '示范未完整播放原速伴奏')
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
    '通过：分轨取消、重新分析、本机复核、保存重载、整段静音示范。落键数与转谱耗时毫秒',
    notes.length,
    Math.round(elapsed),
  )
}
