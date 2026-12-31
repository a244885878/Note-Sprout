import { checkAssets, copyBanks } from './distribution/inputs.mjs'
import { version as desktopVersion } from './version.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { build, createServer } from 'vite'
import { bundle, executable, logo } from './package.mjs'

const require = createRequire(import.meta.url)
const desktop = fileURLToPath(new URL('../', import.meta.url))
const native = resolve(desktop, '../../native')
const dist = join(desktop, 'electron/dist')
const cache = join(native, 'dist')
const [action, ...flags] = process.argv.slice(2)
const base = process.cwd()
const vocals = action === 'test' ? flags.map((path) => resolve(path)) : []
if (process.env.LLVM_MINGW) process.env.LLVM_MINGW = resolve(process.env.LLVM_MINGW)
process.chdir(desktop)
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })

async function buildInputs() {
  const androidSdk = join(homedir(), 'Library/Android/sdk/cmake/3.22.1/bin/cmake')
  const cmake = process.env.CMAKE || (existsSync(androidSdk) ? androidSdk : 'cmake')
  mkdirSync(cache, { recursive: true })
  const header = join(cache, 'miniaudio.h')
  const url = 'https://raw.githubusercontent.com/mackron/miniaudio/0.11.23/miniaudio.h'
  const expected = '7e4f3f13c8fe66df2080ac3dd12a89193e3c2463cb7f067c798abd7331cd8ee6'
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
  if (!existsSync(header) || hash(readFileSync(header)) !== expected) {
    const res = await fetch(url, { signal: AbortSignal.timeout(90000) })
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (!res.ok || hash(bytes) !== expected) throw new Error('miniaudio 下载或校验失败')
    writeFileSync(header, bytes)
  }
  return { cmake, header, url, native, cache, napi: dirname(require.resolve('node-api-headers')) }
}

async function compile(out) {
  const { cmake, header, url, napi } = await buildInputs()
  const dir = join(cache, process.platform + '-' + process.arch)
  const args =
    process.platform === 'win32' ? ['-A', process.arch === 'arm64' ? 'ARM64' : 'x64'] : []
  run(
    cmake,
    '-S',
    native,
    '-B',
    dir,
    ...args,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DNAPI_DIR=' + napi,
    '-DAUDIO_DIR=' + cache,
  )
  run(cmake, '--build', dir, '--config', 'Release', '--parallel', '4')
  if (action === 'test') {
    run(join(dir, 'out', process.platform === 'win32' ? 'audio_test.exe' : 'audio_test'))
    run(process.execPath, 'electron/test/native/sampler.mjs', join(dir, 'out', 'audio.node'))
    run(
      process.execPath,
      'electron/test/native/reviewCore.mjs',
      join(dir, 'out', 'audio.node'),
      ...vocals,
    )
    return
  }
  checkAssets()
  mkdirSync(out, { recursive: true })
  copyFileSync(join(dir, 'out', 'audio.node'), join(out, 'audio.node'))
  // 开发模式没有执行桌面打包插件，单独为原生引擎准备相同文件。
  if (action === 'dev') copyBanks(join(out, 'renderer'))
  run(
    process.execPath,
    join(desktop, 'node_modules/typescript/bin/tsc'),
    '-p',
    'electron/tsconfig.json',
    '--noEmit',
    'false',
    '--outDir',
    out,
  )
  writeFileSync(join(out, 'sprout.png'), logo(512))
  const text = readFileSync(header, 'utf8')
  const start = text.lastIndexOf(
    'This software is available as a choice of the following licenses.',
  )
  if (start < 0) throw Error('缺少 miniaudio 许可')
  writeFileSync(
    join(out, 'miniaudio-LICENSE.txt'),
    'miniaudio 0.11.23\n' + url + '\n\n' + text.slice(start, text.lastIndexOf('*/')).trim() + '\n',
  )
  copyFileSync(
    join(dirname(require.resolve('node-api-headers')), 'LICENSE'),
    join(out, 'Node-API-LICENSE.txt'),
  )
  copyFileSync(resolve(desktop, '../../LICENSE'), join(out, 'LICENSE'))
  copyFileSync(join(cache, 'world/LICENSE.txt'), join(out, 'WORLD-LICENSE.txt'))
  writeFileSync(
    join(out, 'package.json'),
    JSON.stringify({
      name: 'notesprout-desktop',
      productName: '音芽',
      version: desktopVersion,
      main: 'main.js',
      type: 'commonjs',
    }),
  )
}

if (!['test', 'build', 'dev', 'start', 'windows-native', 'windows-cross'].includes(action))
  throw new Error('请指定桌面任务')
if (action === 'windows-cross') {
  if (!['x64', 'arm64'].includes(flags[0]) || flags.length !== 2)
    throw Error('请指定架构和对应的 Electron Windows 压缩包路径')
  const { cross } = await import('./test/distribution/windowsCross.mjs')
  await cross(await buildInputs(), flags[0], resolve(base, flags[1]))
}
if (action === 'windows-native') {
  const { checkWindows } = await import('./test/distribution/windowsNative.mjs')
  checkWindows(await buildInputs())
}
if (action === 'test') await compile()
if (action === 'build') {
  mkdirSync(dist, { recursive: true })
  const check = flags.includes('--check-upgrade')
    ? (await import('./test/distribution/upgrade.mjs')).upgrade
    : undefined
  await bundle(compile, build, check)
}
if (action === 'dev' || action === 'start') {
  const dev = join(cache, 'dev-shell')
  let server
  try {
    if (action === 'dev') {
      await compile(dev)
      server = await createServer({ mode: 'desktop', server: { host: '127.0.0.1', port: 0 } })
      await server.listen()
      const address = server.httpServer.address()
      if (!address || typeof address === 'string') throw new Error('无法启动本机开发服务')
      flags.push('--studio-port=' + address.port)
    } else if (!existsSync(executable)) {
      throw new Error('请先运行 pnpm build:desktop')
    }
    const child = spawn(
      server ? require('electron') : executable,
      server ? [dev, ...flags] : flags,
      { stdio: 'inherit' },
    )
    process.once('SIGINT', () => child.kill())
    process.once('SIGTERM', () => child.kill())
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('exit', (code) => resolve(code ?? 1))
      child.once('error', reject)
    })
  } finally {
    await server?.close()
  }
}
