import { _electron as electron } from 'playwright-core'
import { executable } from '../package.mjs'
import { mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { version } from '../version.mjs'
export async function withProfile(test) {
  const profile = mkdtempSync(join(tmpdir(), 'notesprout-check-'))
  try {
    return await test((check, options = {}) => launch(profile, check, options), profile)
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 })
  }
}

export async function desktop(check, options = {}) {
  return withProfile((run) => run(check, options))
}

async function launch(profile, check, options) {
  let app
  try {
    app = await electron.launch({
      executablePath: options.executable ?? executable,
      args: ['--background', '--mute-audio', '--no-error-dialogs', '--user-data-dir=' + profile],
      timeout: 15000,
    })
    const page = await app.firstWindow({ timeout: 15000 })
    const state = () =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return [win.isVisible(), win.isFocused(), win.webContents.isAudioMuted()]
      })
    assert.deepEqual(await state(), [false, false, true])
    assert.equal(
      await app.evaluate(({ app }) => app.getVersion()),
      options.version ?? version,
      '请重建本机应用',
    )
    assert.equal(
      realpathSync(await app.evaluate(({ app }) => app.getPath('userData'))),
      realpathSync(profile),
      '应用没有使用隔离目录',
    )
    page.setDefaultTimeout(7500)
    await check(page, app)
    assert.deepEqual(await state(), [false, false, true])
  } finally {
    await app?.close()
  }
}
