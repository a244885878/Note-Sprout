import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { packageDesktop } from '../../distribution/installer.mjs'
import { appDir } from '../../distribution/inventory.mjs'
import { desktop } from '../hidden.mjs'
import { waveExport } from '../takes/waveExport.mjs'

await packageDesktop(async ({ app: bundle, executable }) => {
  await desktop(
    async (page, app) => {
      const state = await app.evaluate(({ app }) => {
        const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js')
        return {
          path: app.getAppPath(),
          exe: app.getPath('exe'),
          packaged: app.isPackaged,
          muted: load('./audio.node').status().muted,
        }
      })
      assert.ok(state.packaged && state.muted === 1)
      assert.equal(realpathSync(state.path), realpathSync(appDir(bundle)))
      assert.equal(realpathSync(state.exe), realpathSync(executable))
      let requests = 0
      page.on('request', (r) => {
        if (/^https?:/i.test(r.url())) requests++
      })
      await page.context().setOffline(true)
      await page.reload()
      await page.getByRole('button', { name: '录音与作品', exact: true }).waitFor()
      assert.ok(page.url().startsWith('sprout://studio/'))
      assert.equal(await page.locator('[data-midi]').count(), 88)
      const assets = await page.evaluate(async () => {
        const test = [
          'pitch/swift-f0-0.3.0.onnx',
          'engine/voice-0.bin',
          'engine/mandarin-tokens.txt',
          'banks/FluidR3.bin',
          'banks/Grand.bin',
          'banks/Folk.bin',
          'downloads/NoteSprout-Converter.html',
        ]
        const out = []
        for (const name of test) {
          const response = await globalThis.fetch(
            new globalThis.URL(name, globalThis.location.href),
          )
          const blob = await response.blob()
          out.push(response.ok && blob.size > 1000)
        }
        return out
      })
      assert.equal(assets.length, 7)
      assert.ok(assets.every(Boolean))
      await waveExport(page, app)
      assert.equal(requests, 0)
      console.log('通过临时解包后的离线开曲、演奏、三轨录制与 WAV 导出。未执行系统安装。')
    },
    { executable },
  )
})
