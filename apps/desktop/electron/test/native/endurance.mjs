import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { addSinging } from '../singing/singing.mjs'
import { backing, file } from '../phrase/timing.mjs'

const rate = 48000

// 每半秒同一个测试音。独立伴奏每秒第 200 ms 放置一个左右反相的单帧脉冲。
function fixture(seconds) {
  const score = JSON.parse(file.buffer)
  score.sections = Array.from({ length: Math.ceil(seconds / 120) }, (_, i) => ({
    name: '计时' + (i + 1),
    bars: Array(Math.min(60, seconds / 2 - i * 60)).fill('C 1-1-1-1-'),
  }))
  score.phrasing = Array.from({ length: seconds * 2 }, (_, i) => [i * 500, i * 500 + 220, 60, 72])
  const wav = backing(seconds)
  for (let i = 0; i < seconds; i++) {
    const at = 44 + (i * 22050 + 4410) * 4
    wav.buffer.writeInt16LE(8192, at)
    wav.buffer.writeInt16LE(-8192, at + 2)
  }
  return [{ ...file, buffer: Buffer.from(JSON.stringify(score)) }, wav]
}

async function metrics(app) {
  return app.evaluate(({ app, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (!window || window.isVisible() || window.isFocused() || !window.webContents.isAudioMuted())
      throw Error('验收窗口必须保持隐藏并静音')
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
    const info = load('./audio.node').status()
    if (!info.muted || info.interrupted || info.dropped) throw Error(JSON.stringify(info))
    const all = app.getAppMetrics()
    const total = all.reduce((sum, p) => sum + p.memory.workingSetSize, 0)
    return {
      ...info,
      main: Math.round(process.memoryUsage().rss / 1048576),
      total: Math.round(total / 1024),
    }
  })
}

function events(dir, take) {
  const lines = readFileSync(join(dir, 'Performances', take.id, 'events.jsonl'), 'utf8')
  const notes = []
  const starts = []
  let frames = 0
  for (const source of lines.trim().split('\n')) {
    const { start, origin, frames: count, actions } = JSON.parse(source)
    if (!actions) continue
    assert.equal(start, frames, '分轨记录不连续')
    frames += count
    for (let i = 0; i < actions.length; i += 12) {
      const op = actions[i + 1]
      const planned = Math.round(actions[i + 6] * rate) - origin
      const actual = Math.max(actions[i], planned)
      if (op === 0) notes.push(actual)
      if (op === 5) starts.push(planned)
    }
  }
  assert.equal(frames, take.frames)
  assert.ok(starts.length)
  return { notes, start: starts[0] }
}

async function readTracks(page, id) {
  return page.evaluate(async (id) => {
    const api = globalThis.noteSprout.takes
    const [work] = await api.list()
    if (!work || work.id !== id || work.reason !== 'saved') throw Error('重开后录音不完整')
    let frames = 0,
      lead = 0,
      band = 0
    const pulses = []
    for (let n = 0; frames < work.frames; n++) {
      const chunk = await api.read(id, n)
      if (!chunk || !chunk.lead.length || chunk.lead.length !== chunk.band.length)
        throw Error('分轨长度异常')
      for (let j = 0; j < chunk.band.length; j += 2) {
        const x = chunk.band[j],
          y = chunk.band[j + 1]
        if (Math.abs(x + y) > 0.00001) throw Error('左右声道丢失')
        if (x > 0.18) pulses.push(frames + j / 2)
        band = Math.max(band, Math.abs(x))
        lead = Math.max(lead, Math.abs(chunk.lead[j]), Math.abs(chunk.lead[j + 1]))
      }
      frames += chunk.lead.length / 2
    }
    return { frames, lead, band, pulses }
  }, id)
}

export async function endurance(page, app) {
  const seconds = Number(process.argv[3] ?? 360)
  assert.ok(Number.isInteger(seconds) && seconds >= 4 && seconds <= 360 && seconds % 2 === 0)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) errors.push('出现网络请求')
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  page.setDefaultTimeout(20000)
  await button('播放示范').waitFor()
  const initial = await metrics(app)
  const importing = performance.now()
  await addSinging(page, fixture(seconds))
  await page.locator('[aria-label="播放示范"][aria-disabled="false"]').first().waitFor()
  const importMs = Math.round(performance.now() - importing)
  await click('录音与作品')
  await click('开始录音')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await button('停止录音').waitFor()
  const before = await metrics(app)
  const begin = performance.now()
  await click('播放示范')
  await button('暂停示范').waitFor()
  const samples = [initial, before]
  let minute = 0
  while (await button('暂停示范').isVisible()) {
    assert.ok(performance.now() - begin < (seconds + 15) * 1000, '示范没有按时结束')
    await wait(500)
    const status = await metrics(app)
    const elapsed = (status.frames - before.frames) / rate
    assert.ok(status.frames > samples.at(-1).frames, '音频时钟停止')
    samples.push(status)
    if (elapsed >= (minute + 1) * 60) {
      minute++
      console.log(
        '已运行',
        minute,
        '分钟，发音',
        status.started - before.started,
        '主进程 MiB',
        status.main,
      )
    }
  }
  await button('播放示范').waitFor()
  await click('停止录音')
  await button('录音与作品').waitFor()
  const after = await metrics(app)
  const [take] = await page.evaluate(() => globalThis.noteSprout.takes.list())
  assert.equal(take.reason, 'saved')
  assert.ok(take.lead && take.band && !take.voice && !take.missingMedia)
  const dir = await app.evaluate(({ app }) => app.getPath('userData'))
  const { notes, start } = events(dir, take)
  await page.reload()
  await button('录音与作品').waitFor()
  const audio = await readTracks(page, take.id)
  const delta = (values, step, offset) =>
    Math.max(...values.map((x, i) => Math.abs(x - start - i * step - offset)))
  const noteError = delta(notes, rate / 2, 0)
  const pulseError = delta(audio.pulses, rate, rate / 5)
  const high = (key) => Math.max(...samples.map((s) => s[key]))
  const stats = {
    seconds,
    importMs,
    notes: notes.length,
    pulses: audio.pulses.length,
    started: after.started - before.started,
    dropped: after.dropped,
    backingFrames: after.backingFrames - before.backingFrames,
    noteError,
    pulseError,
    frames: take.frames,
    lead: audio.lead,
    band: audio.band,
    bytes: take.bytes,
    mainMiB: [initial.main, before.main, high('main'), after.main],
    totalMiB: [initial.total, before.total, high('total'), after.total],
  }
  console.log('长曲实测', stats)
  assert.equal(audio.frames, take.frames)
  assert.equal(stats.started, seconds * 2)
  assert.equal(notes.length, seconds * 2)
  assert.equal(audio.pulses.length, seconds)
  assert.ok(audio.lead > 0 && audio.lead < 1 && audio.band > 0 && audio.band < 1)
  assert.ok(noteError <= rate * 0.02 && pulseError <= 1, '录音与伴奏时间偏移')
  assert.ok(Math.abs(stats.backingFrames - seconds * rate) <= rate * 0.1, '伴奏帧数异常')
  assert.equal(after.voices, 0)
  assert.deepEqual(errors, [])
  assert.ok(await page.evaluate((id) => globalThis.noteSprout.takes.remove(id), take.id))
  assert.deepEqual(await page.evaluate(() => globalThis.noteSprout.takes.list()), [])
}
