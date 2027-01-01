import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Recording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import type { Excerpt } from '../../window.ts'
import { continuousSpans } from '../pairAccess.ts'

// 只有离线命令显式要求时才启动。引擎和训练程序都不读取这些测量。
function read(pcm: Int16Array) {
  const script = fileURLToPath(
    new URL(
      '../../../../../../../../tools/transcription/study/independent_pitch.py',
      import.meta.url,
    ),
  )
  const data = execFileSync('python3', ['-B', script], {
    input: pcm,
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: 'pipe',
  })
  let offset = 0
  function lane() {
    const count = data.readUInt32LE(offset)
    offset += 4
    if (!count || offset + count * 16 > data.byteLength) throw new Error('独立测量缺帧')
    const view = Float64Array.from({ length: count * 2 }, (_, i) =>
      data.readDoubleLE(offset + 8 * i),
    )
    offset += 16 * count
    return view
  }
  const tracks = { ac: lane(), cc: lane() }
  if (offset !== data.byteLength) throw new Error('独立测量长度异常')
  return tracks
}

// 评价完整参照中间的 60%。不借相邻可判段解释当前发声。
export function checkPitch(series: Float64Array, [a, b, key]: Note, end: number) {
  const from = (4 * a + b) / 5,
    until = Math.min(end, (a + 4 * b) / 5)
  let low = 0,
    high = series.length / 2
  while (low < high) {
    const mid = (low + high) >>> 1
    if (series[2 * mid]! < from) low = mid + 1
    else high = mid
  }
  if (2 * low >= series.length || series[2 * low]! >= until) return 'masked'
  const values: number[] = []
  for (let j = 2 * low; j < series.length && series[j]! < until; j += 2) {
    const v = series[j + 1]!
    if (v > 0) values.push(v)
  }
  if (!values.length) return 'unvoiced'
  values.sort((x, y) => x - y)
  const mid = values.length >> 1
  const median = values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2
  const distance = Math.abs(Math.round(median) - key)
  return distance === 0 ? 'match' : distance === 1 ? 'adjacent' : 'other'
}

export function reviewPitch(
  input: Recording,
  reference: Note[],
  ranges: Excerpt[],
  missed: Note[],
) {
  const vocal = read(input.vocal.frames.pcm)
  const mix = read(input.mix.frames.pcm)
  const spans = continuousSpans(ranges)
  const area = ([at]: Note) => spans.find((s) => s.start <= at && at < s.end)
  function count(note: Note) {
    const { end } = area(note)!
    return {
      full: note[1] <= end,
      vocalAC: checkPitch(vocal.ac, note, end),
      vocalCC: checkPitch(vocal.cc, note, end),
      mixAC: checkPitch(mix.ac, note, end),
      mixCC: checkPitch(mix.cc, note, end),
    }
  }
  const full = reference.filter((note) => (area(note)?.end ?? -1) >= note[1]).map(count)
  const matches = (key: Exclude<keyof ReturnType<typeof count>, 'full'>) =>
    full.filter((s) => s[key] === 'match').length
  return {
    full: full.length,
    matches: {
      vocalAC: matches('vocalAC'),
      vocalCC: matches('vocalCC'),
      mixAC: matches('mixAC'),
      mixCC: matches('mixCC'),
    },
    failed: missed.map(count),
  }
}
