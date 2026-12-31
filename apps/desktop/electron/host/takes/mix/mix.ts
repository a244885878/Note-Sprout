import { lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { validateTiming } from './alignment'
import type { Mix, Work, Balance } from '../model'
import { mixFile, pendingMix, validId } from '../archive/writer'

export function validMix(mix: Mix) {
  return (
    !!mix &&
    validId(mix.id) &&
    Array.isArray(mix.levels) &&
    mix.levels.length === 3 &&
    Array.from(mix.levels).every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
  )
}

export function balance(work: Work, value: Mix): Balance {
  if (!validMix(value) || value.id !== work.id || !work.frames) throw Error('无效混音')
  const alignment = validateTiming(value.alignment, work.frames, !!work.voice)
  return { levels: Array.from(value.levels), alignment }
}

export async function readMix(dir: string, work: Work) {
  const path = join(dir, mixFile)
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size > 1024) throw Error()
    const data = JSON.parse(await readFile(path, 'utf8'))
    if (data?.version !== 1) throw Error()
    work.mix = balance(work, data)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') work.invalidMix = true
  }
}

// 保存混音只更新小文件。即使设置损坏，原始录音仍按未调整的时间轴和音量读取。
export async function writeMix(dir: string, work: Work, value: Mix) {
  const settings = balance(work, value)
  const path = join(dir, mixFile)
  const temp = join(dir, pendingMix)
  await unlink(temp).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify({ version: 1, id: work.id, ...settings }) + '\n')
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}
