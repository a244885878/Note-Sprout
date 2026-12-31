import assert from 'node:assert/strict'
import { backing, file } from '../phrase/timing.mjs'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 原速原调录音使用与乐队示范相同的伴奏增益。两项录音测试共用这个预期。
const amplitude = 4300
export const expectedBandPeak = (amplitude / 32768) * 0.71

export async function addSignal(page) {
  const tone = backing()
  // 以下是左右声道相反的单频诊断信号。音频输出始终静音。
  for (let i = 0; i < 22050 * 4; i++) {
    const v = Math.round(amplitude * Math.sin((i * 440 * 2 * Math.PI) / 22050))
    tone.buffer.writeInt16LE(v, 44 + i * 4)
    tone.buffer.writeInt16LE(-v, 46 + i * 4)
  }
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('我的曲库')
  await click('添加曲子')
  await page.locator('input[type=file]').first().setInputFiles([file, tone])
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('分轨校验')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
}

export async function media(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const stats = () =>
    app.evaluate(({ app }) =>
      process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/main.js')('./audio.node')
        .status(),
    )
  const inspect = () =>
    page.evaluate(async () => {
      const api = globalThis.noteSprout.takes
      const [take] = await api.list()
      const left = new Float32Array(take.frames)
      let offset = 0,
        first = -1,
        last = -1,
        peak = 0,
        lead = -1,
        leadEnergy = 0,
        bandEnergy = 0,
        diff = 0
      for (let index = 0; offset < take.frames; index++) {
        const piece = await api.read(take.id, index)
        if (!piece || !piece.lead.length) throw Error('缺少片段')
        for (let i = 0; i < piece.band.length; i += 2, offset++) {
          const l = piece.band[i],
            r = piece.band[i + 1]
          if (lead < 0 && Math.abs(piece.lead[i]) > 0.0001) lead = offset
          leadEnergy += piece.lead[i] ** 2
          bandEnergy += l ** 2
          left[offset] = l
          if (Math.abs(l) > 0.004) {
            if (first < 0) first = offset
            last = offset
          }
          peak = Math.max(peak, Math.abs(l))
          diff = Math.max(diff, Math.abs(l + r))
        }
      }
      let crosses = 0
      const n = Math.min(48000, last - first - 9600)
      for (let i = first + 9600; i < first + 9600 + n; i++)
        if (left[i] < 0 && left[i + 1] >= 0) crosses++
      let gap = 0,
        silent = 0
      for (let i = first; i <= last; i++) {
        if (Math.abs(left[i]) < 0.002) gap = Math.max(gap, ++silent)
        else silent = 0
      }
      return {
        gap,
        speeds: take.speeds,
        data: !!take.band,
        missing: !!take.missingMedia,
        balanceDb: 10 * Math.log10(leadEnergy / bandEnergy),
        hz: Math.round((crosses * 48000) / n),
        lead,
        first,
        last,
        peak,
        diff,
        frames: take.frames,
      }
    })
  const run = async (hz, native) => {
    await click('录音与作品')
    await click('开始录音')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const before = await stats()
    await click('播放示范')
    await wait(1600)
    await click('暂停示范')
    await wait(350)
    await click('停止录音')
    await button('录音与作品').waitFor()
    const info = await inspect()
    console.log('录音中的伴奏', info)
    const after = await stats()
    assert.equal(after.muted, 1)
    assert.equal(after.dropped, 0)
    assert.equal(after.backingFrames > before.backingFrames, native)
    assert.ok(info.data && !info.missing && info.first >= 0 && info.lead >= 0)
    assert.ok(info.last - info.first > 48000 && info.frames - info.last > 6000)
    // 保调和移调的两路浮点处理有微小差异。反相残差应低于实测峰值的千分之二。
    assert.ok(
      info.peak > 0.05 && info.peak < 0.25 && info.diff < (native ? 1e-7 : info.peak * 0.002),
    )
    // 原速、变速和移调均在实际录制的两条分轨上核对示范平衡。
    assert.ok(info.balanceDb > -6 && info.balanceDb < 6)
    if (native) assert.ok(Math.abs(info.peak - expectedBandPeak) < 0.001)
    assert.ok(Math.abs(info.hz - hz) < 4)
    assert.ok(Math.abs(info.first - info.lead) < 0.04 * 48000)
    await click('停止示范')
  }
  await addSignal(page)
  await click('静音')
  await click('速度 1 倍')
  await page.getByText('半速', { exact: true }).first().click()
  await button('速度 0.5 倍').waitFor()
  await run(440, false)
  await click('速度 0.5 倍')
  await page.getByText('原速', { exact: true }).first().click()
  await click('升半音')
  await run(466, false)
  await click('恢复原调')
  await run(440, true)
  for (let attempt = 0; attempt < 3; attempt++) {
    await click('录音与作品')
    await click('开始录音')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await click('播放示范')
    await wait(400 + attempt * 73)
    await click('速度 1 倍')
    await page.getByText('半速', { exact: true }).first().click()
    await wait(527 + attempt * 59)
    await click('速度 0.5 倍')
    await page.getByText('原速', { exact: true }).first().click()
    await wait(540)
    await click('停止示范')
    await click('停止录音')
    await button('录音与作品').waitFor()
    const switched = await inspect()
    console.log('录制中切换速度，最长连续静音帧和峰值', switched.gap, switched.peak)
    assert.ok(switched.data && !switched.missing && switched.speeds === 2)
    assert.ok(switched.gap < 0.1 * 48000 && switched.peak < 0.18)
  }
  assert.deepEqual(errors, [])
  console.log('通过静音监听时半速原调、升半音与原生原速伴奏录制')
}
