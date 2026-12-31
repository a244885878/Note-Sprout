import { chromium } from 'playwright-core'
import { desktop } from './hidden.mjs'
import { compare } from './compare/compare.mjs'
import { trial } from './studio/samples.mjs'
import { pedal } from './phrase/pedal.mjs'
import { analysis } from './native/analysis.mjs'
import { separate } from './library/separate.mjs'
import { vocals } from './vocals/vocals.mjs'
import { pitch } from './vocals/pitch.mjs'
import { layers } from './vocals/layers.mjs'
import { syllables } from './vocals/syllables.mjs'
import { drafts } from './library/draft.mjs'
import { singingLive } from './singing/singingLive.mjs'
import { timbres } from './studio/timbres.mjs'
import { capture } from './capture/capture.mjs'
import { record } from './capture/record.mjs'
import { media } from './capture/media.mjs'
import { microphone } from './capture/microphone.mjs'
import { waveExport } from './takes/waveExport.mjs'
import { mixing } from './takes/mixing.mjs'
import { calibrationUI } from './takes/calibrationUI.mjs'
import { startup } from './studio/startup.mjs'
import { endurance } from './native/endurance.mjs'
import { toolbar } from './studio/toolbar.mjs'
import { keyboard } from './studio/keyboard.mjs'
import { guitar } from './studio/guitar.mjs'
import { singing, sparseSinging } from './singing/singing.mjs'
import { whole } from './compare/whole.mjs'
import { performanceTrial, passages } from './native/performance.mjs'
import { stems } from './vocals/stems.mjs'
import { trace } from './vocals/trace.mjs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { duplicates, oldLibrary } from './library/duplicate.mjs'
import { backing, file, lyric } from './phrase/timing.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function check(page, app) {
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const stats = () =>
    app.evaluate(({ app }) => {
      const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
      return load('./audio.node').status()
    })
  const target = (midi) => page.locator('[data-midi="' + midi + '"][aria-current="step"]').waitFor()
  const silent = async () => {
    if (!app) return
    await sleep(220)
    assert.equal((await stats()).voices, 0)
  }
  const start = Date.now()
  await button('播放示范').waitFor()
  assert.equal(await page.locator('[data-midi]').count(), 88)
  assert.equal(await page.evaluate(() => typeof globalThis.require), 'undefined')
  assert.equal(await page.evaluate(() => globalThis.noteSprout?.native), app ? true : undefined)
  if (app) {
    const prefs = await app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
      return [p.sandbox, p.contextIsolation, p.nodeIntegration]
    })
    assert.deepEqual(prefs, [true, true, false])
    assert.equal(page.url(), 'sprout://studio/')
    assert.equal(
      await page.evaluate(() => Object.keys(globalThis.noteSprout).includes('ipcRenderer')),
      false,
    )
    assert.equal(
      await page.evaluate(
        async () => (await fetch('/../package.json').catch(() => null))?.ok ?? false,
      ),
      false,
    )
    const initial = await stats()
    assert.equal(initial.muted, 1, '开始测试前必须静音原生输出')
    console.log('原生输出', initial)
    const shell = await app.evaluate(({ Menu, app }) => ({
      menus: Menu.getApplicationMenu()?.items.map((item) => item.label) ?? [],
      packaged: app.isPackaged,
      name: app.getName(),
      version: app.getVersion(),
    }))
    console.log('桌面应用', shell)
    assert.equal(shell.packaged, true)
    assert.equal(shell.name, '音芽')
    assert.deepEqual(shell.menus, process.platform === 'darwin' ? ['音芽', '编辑', '窗口'] : [])
  } else await click('静音')
  for (const key of ['q', '3', 't']) await page.keyboard.down(key)
  await page.waitForFunction(
    () => globalThis.document.querySelectorAll('[data-midi][aria-pressed="true"]').length === 3,
  )
  if (app) {
    await sleep(80)
    const s = await stats()
    assert.equal(s.started, 3)
    assert.equal(s.voices, 3)
    assert.ok(s.peak > 0 && s.peak < 1)
    await page.keyboard.down('Space')
  }
  for (const key of ['q', '3', 't']) await page.keyboard.up(key)
  if (app) {
    await sleep(180)
    assert.equal((await stats()).voices, 3)
    await page.keyboard.up('Space')
  }
  await silent()
  if (app) {
    // 压测从自动按键到原生回调处理的路径，不把此值当作物理触键到出声时间。
    await page.evaluate(() => {
      const url = URL.createObjectURL(
        new Blob(
          ['let x=1; onmessage=()=>{for(let i=0;i<1e6;i++)x=Math.sin(x+i);postMessage(x)}'],
          { type: 'text/javascript' },
        ),
      )
      const worker = new globalThis.Worker(url)
      worker.onmessage = () => worker.postMessage(0)
      worker.postMessage(0)
      globalThis.finishLoad = () => {
        worker.terminate()
        URL.revokeObjectURL(url)
      }
    })
    const times = []
    let { started } = await stats()
    for (let i = 0; i < 30; i++) {
      const start = performance.now()
      await page.keyboard.down('q')
      while ((await stats()).started === started)
        assert.ok(performance.now() - start < 1000, '未收到落键')
      times.push(performance.now() - start)
      started++
      await page.keyboard.up('q')
      await sleep(22)
    }
    await page.evaluate(() => globalThis.finishLoad())
    assert.equal((await stats()).started, started)
    times.sort((a, b) => a - b)
    console.log(
      '后台计算期间 30 次自动按键到回调计数可见（含测试开销，毫秒）',
      [0.5 * (times[14] + times[15]), times[28], times[29]].map((t) => t.toFixed(2)),
    )
    await silent()
  }
  await click('播放示范')
  await sleep(750)
  await click('暂停示范')
  await silent()
  const paused = app && (await stats()).started
  await sleep(350)
  if (app) assert.equal((await stats()).started, paused)
  await click('继续示范')
  await sleep(450)
  await click('速度 1 倍')
  await page.getByText('半速', { exact: true }).first().click()
  await button('速度 0.5 倍').waitFor()
  await click('速度 0.5 倍')
  await page.getByText('原速', { exact: true }).first().click()
  await button('速度 1 倍').waitFor()
  if (app) {
    await sleep(400)
    const current = await app.browserWindow(page)
    await page.evaluate(() => {
      globalThis.interrupts = 0
      globalThis.noteSprout.onInterrupt(() => globalThis.interrupts++)
    })
    // 测试始终不显示窗口，直接发送隐藏事件验证收音和暂停逻辑。
    await current.evaluate((w) => w.emit('hide'))
    await page.waitForFunction(() => globalThis.interrupts > 0)
    await button('继续示范').waitFor()
    await sleep(600)
    await silent()
    await click('继续示范')
    await button('暂停示范').waitFor()
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('suspend'))
    await button('继续示范').waitFor()
    await silent()
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await sleep(300)
    const previous = await stats()
    await click('继续示范')
    await sleep(1300)
    const recovered = await stats()
    assert.equal(recovered.muted, 1)
    assert.ok(recovered.frames > previous.frames && recovered.started > previous.started)
    console.log('通过：模拟窗口隐藏、休眠和唤醒后恢复')
  }
  await click('停止示范')
  await click('跟谱练习')
  await target(60)
  await page.keyboard.press('w')
  await target(60)
  await page.keyboard.press('q', { delay: 100 })
  await target(64)
  await click('结束练习')
  await silent()
  await click('正式演奏')
  const count = app && (await stats()).started
  await sleep(3100)
  if (app) assert.equal((await stats()).started, count, '正式演奏不代弹')
  await page.keyboard.press('q', { delay: 80 })
  await click('结束演奏')
  await silent()
  console.log('通过：和弦、示范、暂停、继续、变速、等待练习、正式演奏')
  await compare(page, app)
  await click('我的曲库')
  const collection = page.getByRole('dialog', { name: /我的曲库/ })
  const close = collection.locator('button.ant-modal-close')
  await close.hover()
  const background = await close.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished))
    return el.matches(':hover') && globalThis.getComputedStyle(el).backgroundColor
  })
  assert.match(background, /^rgb\(/, '曲库关闭按钮悬停应保留不透明底色')
  await close.click()
  await collection.waitFor({ state: 'hidden' })
  await click('我的曲库')
  await page.getByRole('textbox', { name: '在曲库中搜索' }).fill('窗台')
  await button('选择曲目 窗台上的芽').waitFor()
  await click('添加曲子')
  const upload = (files) => page.locator('input[type=file]').first().setInputFiles(files)
  await upload({ ...file, buffer: Buffer.from('{') })
  await page.getByText(/JSON 格式有误/).waitFor()
  await upload(file)
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('取消的曲目')
  await click('取消')
  assert.equal(await button('选择曲目 取消的曲目').count(), 0)
  await click('添加曲子')
  if (app) {
    await upload([file, { ...backing(), buffer: Buffer.alloc(12) }])
    await page.getByText(/请选择 6 分钟以内的音芽伴奏/).waitFor()
  }
  await upload(app ? [file, backing(), lyric] : [file, lyric])
  await page.getByRole('textbox', { name: '曲名', exact: true }).fill('验收用谱')
  await click('添加并选用')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('播放示范').waitFor()
  await page.reload()
  if (!app) await click('静音')
  await click('我的曲库')
  await click('选择曲目 验收用谱')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
  const before = app && (await stats())
  await click('播放示范')
  await sleep(1300)
  if (app) {
    const s = await stats()
    assert.equal(s.started - before.started, 3)
    assert.ok(s.backingFrames - before.backingFrames > 48000)
    assert.equal(await page.locator('audio:not([paused])').count(), 0)
  }
  await click('暂停示范')
  await silent()
  if (app) {
    const paused = await stats()
    await sleep(250)
    assert.equal((await stats()).backingFrames, paused.backingFrames)
  }
  await click('继续示范')
  await button('播放示范')
    .waitFor({ timeout: 8000 })
    .catch(async (error) => {
      console.error('未能正常结束示范', {
        paused: await button('继续示范').isVisible(),
        hidden: await page.evaluate(() => globalThis.document.hidden),
        audio: app && (await stats()),
        errors,
      })
      throw error
    })
  await silent()
  if (app) {
    await compare(page, app, true)
    await click('跟谱练习')
    await target(60)
    const initial = await stats()
    await page.keyboard.press('w')
    await sleep(120)
    assert.equal((await stats()).backingFrames, initial.backingFrames)
    await page.keyboard.down('q')
    await sleep(650)
    await page.keyboard.up('q')
    await target(64)
    const held = await stats()
    assert.ok(held.backingFrames > initial.backingFrames)
    await sleep(400)
    assert.equal((await stats()).backingFrames, held.backingFrames)
    await click('结束练习')
    await click('播放示范')
    await sleep(400)
    await page.getByText('弹唱伴奏', { exact: true }).first().click()
    await sleep(300)
    const switched = await stats()
    await sleep(350)
    assert.equal((await stats()).backingFrames, switched.backingFrames)
    await click('停止示范')
    await silent()
    console.log('通过：等待时冻结伴奏，切换弹唱清除旧音')
    // 在独立测试曲库中走真实设备回调，静音压测不会改变系统音量。
    await click('静音')
    const beforeLine = await stats()
    await page.evaluate(() => {
      const api = globalThis.noteSprout
      const motion = Float32Array.from({ length: 50 }, (_, i) =>
        i % 2 ? -i / 12 : Math.min(0, (i - 8) * 4),
      )
      const key = {
        midi: 60,
        velocity: 68,
        at: api.time(),
        duration: 0.22,
        offset: 0,
        manual: false,
        leadRms: 0.08,
      }
      const breath = { seconds: 0.086, dropDb: 6 }
      api.send({
        type: 'strike',
        note: {
          ...key,
          id: 99999,
          tone: 'violin',
          line: { entry: 0, attack: 0.005, before: 0, after: 0.04, endDb: 0, motion, breath },
        },
      })
      api.send({
        type: 'strike',
        note: {
          ...key,
          id: 99998,
          tone: 'normal',
          contour: { softness: 0.4, before: 0.01, after: 0.04, support: 0, warmth: 0.65, breath },
        },
      })
    })
    await sleep(120)
    assert.equal(
      (await stats()).started,
      beforeLine.started + 2,
      '原生引擎没有接到弓弦和钢琴的收声指令',
    )
    await silent()
    const baseline = await stats()
    await page.evaluate(() => {
      const api = globalThis.noteSprout
      globalThis.backingFailed = false
      api.onInterrupt((failed) => {
        if (failed) globalThis.backingFailed = true
      })
      api.load(new Uint8Array(22050 * 4 * 2))
      api.send({ type: 'backing', at: api.time(), from: 0, until: 2 })
      api.send({ type: 'pedal', down: true })
      for (let i = 0; i < 32; i++) {
        const id = 100000 + i
        api.send({
          type: 'strike',
          note: {
            id,
            tone: 'piano',
            midi: 44 + i,
            velocity: 60,
            at: 0,
            duration: 2,
            offset: 0,
            manual: true,
          },
        })
        api.send({ type: 'release', id })
      }
    })
    await sleep(240)
    const heldVoices = await stats()
    assert.equal(heldVoices.voices, 32)
    assert.equal(heldVoices.started - baseline.started, 32)
    assert.ok(heldVoices.backingFrames > baseline.backingFrames)
    await page.evaluate(() => {
      const api = globalThis.noteSprout
      api.send({ type: 'pedal', down: false })
      api.send({ type: 'stopBacking' })
      api.load(new Uint8Array())
    })
    await silent()
    assert.equal(await page.evaluate(() => globalThis.backingFailed), false, '清空伴奏时出错')
    console.log('通过：32 声部与伴奏同时处理，松开踏板后收音')
  }
  if (app) {
    const pairs = process.argv.slice(2)
    if (pairs.length) {
      assert.equal(pairs.length % 2, 0, '请成对传入本机曲谱和伴奏路径')
    }
    for (let i = 0; i < pairs.length; i += 2) {
      await click('我的曲库')
      await click('添加曲子')
      const start = performance.now()
      await upload(pairs.slice(i, i + 2))
      await page.getByRole('textbox', { name: '曲名', exact: true }).fill('本机对照 ' + (i / 2 + 1))
      await click('添加并选用')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
      const prior = await stats()
      const elapsed = performance.now() - start
      await click('播放示范')
      await button('暂停示范').waitFor()
      await sleep(1800)
      const after = await stats()
      assert.ok(after.backingFrames - prior.backingFrames > 48000)
      await click('停止示范')
      await silent()
      console.log(
        '本机对照',
        i / 2 + 1,
        '导入至可演奏',
        elapsed.toFixed(1),
        'ms，伴奏帧数',
        after.backingFrames - prior.backingFrames,
      )
    }
  }
  await click('我的曲库')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('通过：曲库、损坏输入、取消、保存、重载、歌词与伴奏、Esc', Date.now() - start, 'ms')
  if (app) {
    const final = await stats()
    console.log('原生统计', final)
    assert.equal(final.dropped, 0)
    assert.equal(final.muted, 1)
  }
}
async function web() {
  const server = await preview({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    preview: { host: '127.0.0.1', port: 0 },
  })
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
    const context = await browser.newContext({ viewport: { width: 1360, height: 880 } })
    const page = await context.newPage()
    const dedupe = process.argv.includes('--duplicates')
    if (dedupe) await page.addInitScript(oldLibrary)
    await page.goto(server.resolvedUrls.local[0])
    if (dedupe) await duplicates(page)
    else await check(page)
  } finally {
    await browser?.close()
    await server.close()
  }
}
if (process.argv.includes('--web')) await web()
else if (process.argv[2] === '--duplicates') await desktop(duplicates)
else if (process.argv[2] === '--review') await desktop(analysis)
else if (process.argv[2] === '--timbres') await desktop(timbres)
else if (process.argv[2] === '--capture') await desktop(capture)
else if (process.argv[2] === '--record') await desktop(record)
else if (process.argv[2] === '--media') await desktop(media)
else if (process.argv[2] === '--microphone') await desktop(microphone)
else if (process.argv[2] === '--wave') await desktop(waveExport)
else if (process.argv[2] === '--mixing') await desktop(mixing)
else if (process.argv[2] === '--calibration') await desktop(calibrationUI)
else if (process.argv[2] === '--startup') await startup()
else if (process.argv[2] === '--endurance') await desktop(endurance)
else if (process.argv[2] === '--toolbar') await desktop(toolbar)
else if (process.argv[2] === '--keyboard') await desktop(keyboard)
else if (process.argv[2] === '--guitar') await desktop(guitar)
else if (process.argv[2] === '--singing-live')
  await desktop((page, app) => singingLive(page, app, process.argv.slice(3)))
else if (process.argv[2] === '--singing') {
  const files = process.argv.slice(3)
  await desktop((page, app) => singing(page, app, files))
  if (!files.length) await desktop(sparseSinging)
} else if (process.argv[2] === '--whole')
  await desktop((page, app) => whole(page, app, process.argv.slice(3)))
else if (process.argv[2] === '--ensemble')
  await desktop((page, app) =>
    process.argv.length > 3
      ? passages(page, process.argv.slice(3), '综合演奏', '下一处转段')
      : performanceTrial(page, app, '综合演奏'),
  )
else if (process.argv[2] === '--sections')
  await desktop((page, app) =>
    process.argv.length > 3
      ? passages(page, process.argv.slice(3), '段落变化', '下一处转段')
      : performanceTrial(page, app, '段落变化'),
  )
else if (process.argv[2] === '--phrase-pedal')
  await desktop((page, app) =>
    process.argv.length > 3
      ? passages(page, process.argv.slice(3), '乐句踏板', '下一处踏板')
      : performanceTrial(page, app, '乐句踏板'),
  )
else if (process.argv[2] === '--articulation')
  await desktop((page, app) => performanceTrial(page, app, '连奏与换气'))
else if (process.argv[2] === '--dynamics') await desktop(performanceTrial)
else if (process.argv[2] === '--stems') await desktop((page) => stems(page, process.argv.slice(3)))
else if (process.argv[2] === '--trace')
  await desktop((page, app) => trace(page, app, process.argv.slice(3)))
else if (process.argv[2] === '--draft') await desktop(drafts)
else if (process.argv[2] === '--syllables')
  await desktop((page) => syllables(page, process.argv.slice(3)))
else if (process.argv[2] === '--layers')
  await desktop((page) => layers(page, process.argv.slice(3)))
else if (process.argv[2] === '--pitch') await desktop((page) => pitch(page, process.argv.slice(3)))
else if (process.argv[2] === '--vocals')
  await desktop((page) => vocals(page, process.argv.slice(3)))
else if (process.argv[2] === '--separate')
  await desktop((page, app) => separate(page, app, process.argv.slice(3)))
else if (process.argv[2] === '--pedal') await desktop(pedal)
else if (['--samples', '--rotate', '--key-up'].includes(process.argv[2]))
  await desktop((page, app) => trial(page, app, process.argv.slice(3), process.argv[2]))
else await desktop(process.argv.includes('--compare') ? compare : check)
