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
  await button('清除采样').click()
  await button('选择钢琴单音').waitFor()
  assert.equal(await ready.count(), 0)
  await select('对照项目', '网页与原生')
  console.log('通过：2 档与 16 档试键、重复、损坏后保留、替换与清除采样')
}
