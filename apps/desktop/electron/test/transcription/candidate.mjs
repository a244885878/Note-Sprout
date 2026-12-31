import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants, cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { build } from 'vite'
import { desktop, desktopBuild } from '../../distribution/inputs.mjs'
import { appDir, sealApp, verifyApp } from '../../distribution/inventory.mjs'
import { appPath, executable } from '../../package.mjs'
import { withProfile } from '../hidden.mjs'

// 仅在试验副本中替换新导入使用的入口。旧谱恢复走原来的完整相对路径。
// 正式打包和网页构建不读取此文件，也没有运行时切换开关。
function options(dir) {
  const base = desktopBuild(dir)
  const candidate = join(desktop, 'electron/renderer/transcription/trial/review.ts')
  const first = join(desktop, 'electron/renderer/transcription/trial/intake/primary.ts')
  return {
    ...base,
    root: desktop,
    envDir: false,
    logLevel: 'warn',
    build: { ...base.build, emptyOutDir: false },
    resolve: {
      alias: {
        './native': candidate,
        './lead/route': first,
        '../../transcribe/pipeline/lead/route': first,
      },
    },
    plugins: [
      ...base.plugins,
      {
        name: 'check-transcription-trial',
        generateBundle(_, bundle) {
          const ids = Object.values(bundle)
            .filter((item) => item.type === 'chunk')
            .flatMap((item) => item.moduleIds.map((id) => id.replaceAll('\\', '/')))
          for (const path of ['trial/review.ts', 'trial/intake/primary.ts', 'review.ts']) {
            assert(
              ids.some((id) => id.endsWith('/electron/renderer/transcription/' + path)),
              '缺少主声入口 ' + path,
            )
          }
        },
      },
    ],
  }
}

export async function withCandidate(test) {
  const baseline = verifyApp(appPath)
  const stage = mkdtempSync(join(tmpdir(), 'notesprout-transcription-'))
  try {
    const copy = join(stage, basename(appPath))
    const old = appDir(appPath)
    const skip = new Set([join(old, 'renderer'), join(old, 'desktop-manifest.json')])
    cpSync(appPath, copy, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
      filter: (source) => !skip.has(source),
    })
    const root = appDir(copy)
    await build(options(join(root, 'renderer')))
    sealApp(root)
    if (process.platform === 'darwin') {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', copy])
      execFileSync('codesign', ['--verify', '--deep', '--strict', copy])
    }
    const manifest = verifyApp(copy)
    const binary = join(copy, relative(appPath, executable))
    // 每次调用都使用一次性曲库，同一调用中可多次关闭、重开。
    return await test(
      (check) => withProfile((run) => check((fn) => run(fn, { executable: binary }))),
      manifest,
    )
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
    assert.deepEqual(verifyApp(appPath), baseline, '基线客户端发生变化')
  }
}
