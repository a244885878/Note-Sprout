import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const cpu = { x64: 'x86_64', arm64: 'aarch64' }

function tool(name, args) {
  if (!process.env.LLVM_MINGW) throw Error('请用 LLVM_MINGW 指定 LLVM-MinGW 目录')
  const path = resolve(process.env.LLVM_MINGW, 'bin', name)
  return args ? execFileSync(path, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }) : path
}

function checkArch(headers, arch) {
  assert.ok(headers.includes('Arch: ' + cpu[arch] + '\n'), 'Windows 二进制架构不符 ' + arch)
  assert.ok(headers.includes('AddressSize: 64bit'))
}

export function checkHost(path, arch, symbols) {
  const pe = tool('llvm-readobj', ['--file-headers', '--coff-exports', path])
  checkArch(pe, arch)
  const entries = new Set([...pe.matchAll(/^\s+Name: (\w+)$/gm)].map((m) => m[1]))
  for (const name of symbols) assert.ok(entries.has(name), 'Electron 缺少 ' + name)
}

export function checkAddon(path, arch, napi) {
  const image = tool('llvm-readobj', ['--file-headers', '--coff-imports', '--coff-exports', path])
  checkArch(image, arch)
  assert.ok(/IMAGE_FILE_DLL\b/.test(image), '模块不是 Windows DLL')
  const exports = [...image.matchAll(/^Export \{\s+Ordinal: \d+\s+Name: (\w+)/gm)].map((m) => m[1])
  assert.ok(exports.includes('napi_register_module_v1'))
  assert.ok(exports.includes('node_api_module_get_api_version_v1'))

  // 插件不能依赖另行安装 Node.js、LLVM 或 MinGW 的共享运行库。
  const deps = [...image.matchAll(/^(DelayImport|Import) \{\s+Name: (\S+)/gm)]
  const normal = deps.filter((m) => m[1] === 'Import').map((m) => m[2])
  assert.ok(normal.length && normal.some((dll) => /^kernel32\.dll$/i.test(dll)))
  for (const name of normal) assert.match(name, /^(kernel32|api-ms-win-crt-[\w-]+|ucrtbase)\.dll$/i)
  assert.deepEqual(
    deps.filter((m) => m[1] === 'DelayImport').map((m) => m[2]),
    ['node.exe'],
  )
  const delayed = image.slice(image.indexOf('DelayImport {'))
  const symbols = [...delayed.matchAll(/^\s+Symbol: (\w+) /gm)].map((m) => m[1]).sort()
  const sdk = new Set(readFileSync(join(napi, 'def/node_api.def'), 'utf8').split(/\r?\n/))
  assert.ok(symbols.includes('napi_create_function'))
  for (const name of symbols) assert.ok(sdk.has(name), 'Node-API 未声明接口 ' + name)
  const names = tool('llvm-nm', [path])
  assert.ok(/ D __pfnDliNotifyHook2$/m.test(names), '缺少宿主查找钩子')
  assert.ok(/ T __delayLoadHelper2$/m.test(names), '未链接延迟加载实现')
  return symbols
}

export function compileWindows(inputs, dir, arch) {
  const { cmake, native, napi, cache } = inputs
  if (!Object.hasOwn(cpu, arch)) throw Error('仅支持 x64 与 ARM64')
  const prefix = cpu[arch] + '-w64-mingw32-'
  const settings = [
    '-DCMAKE_SYSTEM_NAME=Windows',
    '-DCMAKE_SYSTEM_PROCESSOR=' + cpu[arch],
    '-DCMAKE_CXX_COMPILER=' + tool(prefix + 'clang++'),
    '-DCMAKE_RC_COMPILER=' + tool(prefix + 'windres'),
    '-DLLVM_DLLTOOL=' + tool('llvm-dlltool'),
    '-DCMAKE_BUILD_TYPE=Release',
    '-DNAPI_DIR=' + napi,
    '-DAUDIO_DIR=' + cache,
  ]
  const run = (...args) => execFileSync(cmake, args, { stdio: 'inherit', windowsHide: true })
  run('-S', native, '-B', dir, '-G', 'Ninja', ...settings)
  run('--build', dir, '--config', 'Release', '--target', 'audio', '--parallel', '3')
  const addon = join(dir, 'out/audio.node')
  const symbols = checkAddon(addon, arch, napi)
  console.log('Windows', arch, '原生模块已验证，延迟调用', symbols.length, '个 Node-API 接口')
  return { addon, symbols }
}

export function checkWindows(inputs) {
  const dir = mkdtempSync(join(inputs.cache, 'windows-native-'))
  try {
    const x64 = compileWindows(inputs, join(dir, 'x64'), 'x64')
    const arm = compileWindows(inputs, join(dir, 'arm64'), 'arm64')
    assert.deepEqual(x64.symbols, arm.symbols)
    assert.throws(() => checkAddon(arm.addon, 'x64', inputs.napi), /架构不符/)
  } finally {
    rmSync(dir, { force: true, recursive: true, maxRetries: 4 })
  }
}
