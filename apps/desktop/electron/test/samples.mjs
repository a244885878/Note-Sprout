import assert from 'node:assert/strict'

// 在内存中构造不同谐波含量的单音测试信号，不保存或携带录音文件。
function signal(layer) {
  const b = Buffer.alloc(44 + 2 * 12000)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(24000, 24)
  b.writeUInt32LE(48000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(b.length - 44, 40)
  for (let i = 0; i < 12000; i++) {
    const phase = (2 * Math.PI * 440 * i) / 24000
    b.writeInt16LE(
      Math.round(8000 * Math.sin(phase) + 300 * layer * Math.sin(2 * phase)),
      44 + 2 * i,
    )
  }
  return { name: 'A4v' + layer + '.wav', mimeType: 'audio/wav', buffer: b }
}

export async function samples(dialog, button, select) {
  await select('对照项目', '多力度实录', false)
  const input = dialog.locator('input[type=file]')
  await input.setInputFiles([signal(2), signal(2)])
  await dialog.getByText(/重复了/).waitFor()
  await input.setInputFiles([signal(1), signal(16)])
  const ready = button('播放对照')
  await ready.waitFor({ timeout: 12000 })
  assert.match(await dialog.innerText(), /1 个音高 · 2 档力度/)
  await input.setInputFiles([signal(1), { ...signal(16), buffer: Buffer.alloc(42) }])
  await dialog.getByText(/0.1 至 60 秒/).waitFor()
  assert.ok(await ready.isVisible())
  await input.setInputFiles(Array.from({ length: 16 }, (_, i) => signal(i + 1)))
  await dialog.getByText(/1 个音高 · 16 档力度/).waitFor()
  await ready.waitFor({ timeout: 12000 })
  await select('对照项目', '内置与实录')
  await select('对照项目', '同键轮换', false)
  await dialog.getByText(/没有同档多次实录/).waitFor()
  assert.equal(await ready.count(), 0)
  await input.setInputFiles([
    { ...signal(1), name: 'A4v5r1.wav' },
    { ...signal(1), name: 'A4v5r2.wav' },
  ])
  await dialog.getByText(/两版录音没有差异/).waitFor()
  await input.setInputFiles(
    [1, 3, 7, 9].map((layer, i) => ({
      ...signal(layer),
      name: 'A4v' + (i < 2 ? 5 : 12) + 'r' + (1 + (i % 2)) + '.wav',
    })),
  )
  await ready.waitFor({ timeout: 12000 })
  await select('连击力度', '第 12 档 · 2 次')
  assert.equal(await dialog.locator('.comparison-strip rect').count(), 8)
  await select('对照项目', '独立松键声', false)
  await input.setInputFiles(signal(4))
  await dialog.getByText(/松键录音请用/).waitFor()
  await input.setInputFiles({ ...signal(4), name: 'C4up.wav' })
  await ready.waitFor({ timeout: 12000 })
  assert.equal(await dialog.locator('.comparison-strip rect').count(), 3)
  await button('清除采样').click()
  await button('选择松键录音').waitFor()
  await select('对照项目', '同键轮换')
  assert.equal(await dialog.locator('.comparison-strip rect').count(), 8)
  await button('清除采样').click()
  await button('选择钢琴单音').waitFor()
  assert.equal(await ready.count(), 0)
  await select('对照项目', '网页与原生')
  console.log('通过：2 档与 16 档试键、重复、损坏后保留、替换与清除采样')
}

export async function trial(page, app, files, mode) {
  const rotate = mode === '--rotate',
    keyUp = mode === '--key-up'
  const experiment = keyUp ? '独立松键声' : rotate ? '同键轮换' : '多力度实录'
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const stats = () =>
    app.evaluate(({ app }) => {
      const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
      return load('./audio.node').status()
    })
  const before = await stats()
  assert.equal(before.muted, 1)
  assert.equal(before.sampleBytes, 0)
  const dialog = page.getByRole('dialog', { name: '钢琴对照' })
  await click('我的曲库')
  await click('钢琴对照')
  await button('播放对照').waitFor()
  await dialog.getByRole('combobox', { name: '对照项目' }).click()
  await page
    .locator('.ant-select-item-option-content')
    .filter({ hasText: experiment })
    .first()
    .click()
  // 默认使用测试信号。明确提供单音路径时用本机的 C4 音域验收。
  const wave = files.length
    ? files
    : keyUp
      ? [{ ...signal(5), name: 'C4up.wav' }]
      : [signal(3), signal(13)].map((file, i) => ({
          ...file,
          name: rotate ? 'C4v8r' + (i + 1) + '.wav' : file.name.replace('A4', 'C4'),
        }))
  await dialog.locator('input[type=file]').setInputFiles(wave)
  await button('播放对照').waitFor({ timeout: 30000 })
  await click('播放对照')
  await page.getByText('请再听版本 B 的琴声。').waitFor()
  await page.getByText('版本 B', { exact: true }).click()
  await click('听不出区别')
  const start = performance.now()
  await click('在演奏室试用' + experiment)
  await button('恢复原声').waitFor({ timeout: 15000 })
  const loaded = await stats()
  assert.ok(loaded.sampleBytes > 0)
  const elapsed = performance.now() - start
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.music-dialog.comparison').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.locator('.music-dialog.collection').waitFor({ state: 'detached' })
  }
  await close()
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  let count = before.sampleStarts
  const counts = []
  async function verify() {
    await pause(keyUp ? 460 : 220)
    const state = await stats()
    assert.equal(state.muted, 1)
    assert.equal(state.dropped, before.dropped)
    assert.equal(state.voices, 0)
    assert.ok(state.sampleStarts > count, '未触发本机单音')
    counts.push(state.sampleStarts - count)
    count = state.sampleStarts
  }
  await page.keyboard.press('q', { delay: 80 })
  await verify()
  await click('播放示范')
  await pause(950)
  await click('停止示范')
  await verify()
  await click('跟谱练习')
  await page.locator('[data-midi="60"][aria-current="step"]').waitFor()
  await page.keyboard.press('q', { delay: 100 })
  await click('结束练习')
  await verify()
  await click('正式演奏')
  await pause(3100)
  await page.keyboard.press('q', { delay: 100 })
  await click('结束演奏')
  await verify()
  await click('我的曲库')
  await click('钢琴对照')
  await click('恢复原声')
  await button('恢复原声').waitFor({ state: 'hidden' })
  await close()
  await page.keyboard.press('q', { delay: 80 })
  await pause(180)
  const final = await stats()
  assert.equal(final.sampleBytes, 0)
  assert.equal(final.sampleStarts, count)
  assert.ok(final.started > before.started + counts.reduce((sum, n) => sum + n, 0))
  console.log('通过：本机单音接入四种演奏方式，恢复后原生采样内存归零', {
    ms: elapsed.toFixed(1),
    bytes: loaded.sampleBytes,
    counts,
  })
}
