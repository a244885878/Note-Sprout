import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { desktop } from '../hidden.mjs'

// 每次都用新的临时曲库。计时含启动器、自动化按键和查询开销；不能表示声卡出声延迟。
export async function startup() {
  const trials = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    await desktop(async (page, app) => {
      const status = () =>
        app.evaluate(({ app }) => {
          const load = process
            .getBuiltinModule('module')
            .createRequire(app.getAppPath() + '/main.js')
          return load('./audio.node').status()
        })
      await page.getByRole('button', { name: '播放示范', exact: true }).waitFor()
      assert.equal(await page.locator('[data-midi]').count(), 88)
      const ready = performance.now() - start
      const initial = await status()
      assert.equal(initial.started, 0)
      assert.equal(initial.muted, 1)
      const key = performance.now()
      await page.keyboard.down('q')
      let current = await status()
      while (!current.started || !current.peak) {
        assert.ok(performance.now() - key < 1500, '首次按键未产生音频')
        current = await status()
      }
      const first = performance.now()
      await page.keyboard.up('q')
      assert.ok(current.peak > 0 && current.peak < 1)
      assert.equal(current.started, 1)
      assert.equal(current.dropped, 0)
      await wait(240)
      assert.equal((await status()).voices, 0)
      trials.push([ready, first - key, first - start])
    })
  }
  const median = [0, 1, 2].map(
    (column) => trials.map((row) => row[column]).sort((a, b) => a - b)[2],
  )
  const ms = (values) => values.map((n) => Math.round(n * 100) / 100)
  console.log('启动至键盘就绪、自动按键至首个非零峰值、启动至首个非零峰值（毫秒）', trials.map(ms))
  console.log('5 次独立启动中位数，含自动化开销', ms(median))
}
