import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { addSinging } from '../singing/singing.mjs'
import { fakeInput } from '../capture/microphone.mjs'

const widths = [760, 840, 900, 901, 960, 1024, 1051, 1100, 1101, 1180, 1280, 1351, 1440]

async function checkHover(page) {
  const tools = page.getByRole('group', { name: '演奏工具' })
  for (const name of ['录音与作品', '木吉他', '弹唱编配']) {
    const button = tools.getByRole('button', { name, exact: true })
    await button.hover()
    const background = await button.evaluate(async (el) => {
      await Promise.allSettled(el.getAnimations().map((animation) => animation.finished))
      return el.matches(':hover') && globalThis.getComputedStyle(el).backgroundColor
    })
    assert.match(background, /^rgb\(/, name + '悬停时应保留不透明底色')
  }
}

async function checkLayout(page, app, immersive, active) {
  for (const width of widths) {
    await app.evaluate(({ BrowserWindow }, w) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setContentSize(w, w === 760 ? 496 : 720)
      if (window.isVisible() || window.isFocused() || !window.webContents.isAudioMuted())
        throw Error('窗口状态异常')
    }, width)
    await page.evaluate(
      () =>
        new Promise((done) =>
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => done())),
        ),
    )
    const result = await page.evaluate(
      ({ immersive, active }) => {
        const doc = globalThis.document
        const toolbar = immersive ? '.reading' : '.desktop-bar'
        const controls = [...doc.querySelectorAll(toolbar + ' button')].filter(
          (b) =>
            b.getClientRects().length && globalThis.getComputedStyle(b).visibility === 'visible',
        )
        const issues = []
        for (const b of controls) {
          const name = b.getAttribute('aria-label') || b.textContent
          const box = b.getBoundingClientRect()
          if (box.left < 0 || box.right > globalThis.innerWidth || box.top < 0)
            issues.push('越界 ' + name)
          if (
            !b.disabled &&
            !b.contains(doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          )
            issues.push('遮挡 ' + name)
        }
        if (active) {
          const stop = doc.querySelector(toolbar + ' .take-stop')
          if (!stop?.querySelector('.take-voice')?.getBoundingClientRect().width)
            issues.push('缺少人声提示')
          if (!stop || stop.scrollWidth > stop.clientWidth + 1) issues.push('计时被截断')
          if (immersive && stop) {
            const pos = stop.getBoundingClientRect()
            for (const name of [
              '.measure-position > span',
              '.playing-title',
              '.cue > :not(.playing-guide)',
              '.playing-guide .instruction > *',
              '.playing-guide .target',
              '.playing-guide .upcoming > *',
            ]) {
              for (const element of doc.querySelectorAll('.reading ' + name)) {
                const box = element.getBoundingClientRect()
                if (box.width && box.left < pos.right && box.right > pos.left)
                  issues.push('计时遮挡 ' + name)
              }
            }
          }
        }
        if (!immersive) {
          const tools = doc.querySelector('.desktop-tools')
          const first = tools.firstElementChild.getBoundingClientRect()
          if (first.left < doc.querySelector('.masthead .controls').getBoundingClientRect().right)
            issues.push('控件重叠')
          if (
            !active &&
            globalThis.innerWidth >= 1024 &&
            globalThis.innerWidth <= 1100 &&
            !['录音', '木吉他', '弹唱编配'].every((t) => tools.innerText.includes(t))
          )
            issues.push('标题过早折叠')
        }
        return issues
      },
      { immersive, active },
    )
    assert.deepEqual(result, [], width + 'px ' + result.join('、'))
  }
}

export async function toolbar(page, app) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog', { name: '录音与作品' })
  await addSinging(page)
  await fakeInput(page)
  await page.evaluate(() => {
    globalThis.simulation.mode = 'live'
  })
  await checkLayout(page, app, false, false)
  await checkHover(page)
  await click('录音与作品')
  await dialog.getByRole('checkbox', { name: '同时录人声' }).check()
  await click('开始录音')
  await dialog.waitFor({ state: 'detached' })
  await button('停止录音').waitFor()
  await checkLayout(page, app, false, true)
  await page.getByRole('switch', { name: '沉浸模式' }).click()
  const waitForReading = async () => {
    await page.locator('.reading .take-stop').waitFor()
    await wait(425)
  }
  await click('播放示范')
  await waitForReading()
  await click('暂停示范')
  await checkLayout(page, app, true, true)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(760, 496),
  )
  await click('继续示范')
  await click('停止示范')
  await button('播放示范').waitFor()
  await click('跟谱练习')
  await waitForReading()
  await checkLayout(page, app, true, true)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(760, 496),
  )
  await click('退出沉浸模式')
  await click('结束练习')
  await click('播放示范')
  await waitForReading()
  await click('停止录音')
  await page.locator('.reading .take-stop').waitFor({ state: 'detached' })
  await click('停止示范')
  await button('录音与作品').waitFor()
  await page.evaluate(() => Promise.all(globalThis.simulation.contexts.map((c) => c.close())))
  const [item] = await page.evaluate(() => globalThis.noteSprout.takes.list())
  assert.ok(item.voice && item.frames > 0 && item.reason === 'saved')
  assert.deepEqual(errors, [])
  console.log('通过工具栏、录音与沉浸控制独立点击，窗口宽度数', widths.length)
}
