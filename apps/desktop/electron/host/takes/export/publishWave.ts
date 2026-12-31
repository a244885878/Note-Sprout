import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { lstat, rename, unlink } from 'node:fs/promises'
import type { ExportResult } from '../model'

// 同目录暂存。只在编码完成且临时文件与报告一致时才替换目标，原始分轨不在操作范围内。
export async function publishWave(
  output: string,
  signal: AbortSignal,
  encode: (temp: string) => Promise<ExportResult>,
): Promise<ExportResult> {
  const temp = join(dirname(output), '.sprout-' + randomUUID() + '.part')
  try {
    if (signal.aborted) return { status: 'cancelled' }
    const result = await encode(temp)
    if (signal.aborted) return { status: 'cancelled' }
    if (result.status === 'saved') {
      const file = await lstat(temp)
      if (
        !file.isFile() ||
        file.size !== result.info.bytes ||
        file.size !== 44 + 4 * result.info.frames
      )
        throw Error('导出长度错误')
      if (signal.aborted) return { status: 'cancelled' }
      await rename(temp, output)
    }
    return result
  } finally {
    await unlink(temp).catch(() => {})
  }
}
