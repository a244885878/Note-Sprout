import { reviewedSections } from '../transcribe/melodyGrid'
import { readExpression } from '../library/expression'
import { readPhrasing, type Phrasing } from '../library/phrasing'
import { maxAudioBytes, maxAudioSeconds } from '../transcribe/audio'
import { recoverPcm } from '../transcribe/residual'
import { readBacking } from '../band/recordingPcm'
import { analysisVersion } from '../transcribe/version'
import type { Definition } from './definition'
import { pianoLevels, pianoStrokes } from './pianoLevels'
import { applyDynamics, vocalStrokes, type Stroke } from './performanceDynamics'
import { enhancedKey, fileKey } from './fileKey'
import type { EnhancementTask } from './enhanceCore'
import { runEnhancement } from './runEnhancement'
import { splitVowels } from './vowelBoundary'
import { checkVocalTurns, vocalTurns } from './vocalTurns'

export const nativeDownloads = [
  {
    label: 'macOS',
    url: 'https://a244885878.github.io/Note-Sprout/downloads/NoteSprout-Native-macOS.zip',
  },
  {
    label: 'Windows x64',
    url: 'https://a244885878.github.io/Note-Sprout/downloads/NoteSprout-Native-Windows-x64.zip',
  },
]

type VocalDraft = Extract<Definition, { format: 'JSON' }>

function automatic(data: Definition): data is VocalDraft {
  return (
    data.format === 'JSON' &&
    data.backing === true &&
    !data.sheet.title &&
    !data.sheet.instrumental &&
    data.sheet.vocalAnalysis === analysisVersion &&
    Array.isArray(data.sheet.phrasing) &&
    !!data.sheet.phrasing.length &&
    Array.isArray(data.sheet.expression) &&
    data.sheet.expression.length === data.sheet.phrasing.length
  )
}

export function canEnhance(data: Definition): data is VocalDraft {
  return automatic(data) && !data.sheet.nativeVersion && !data.sheet.performanceVersion
}

// 第二版已经有实测力度。只核对连唱中两侧都大跳、三颗音都保留自动测量值的高音。
function isolatedPeak(notes: Phrasing, i: number, curves: unknown[]) {
  if (i < 2 || i + 2 >= notes.length) return false
  const [start, end, key] = notes[i]!
  const left = notes[i - 1]!
  const right = notes[i + 1]!
  if (
    end - start < 165 ||
    start - left[1] > 70 ||
    right[0] - end > 70 ||
    key - Math.max(left[2], right[2]) < 7
  )
    return false
  for (let j = i - 1; j <= i + 1; j++) {
    const [from, to] = notes[j]!
    const curve = readExpression(curves[j], to - from)
    if (!curve?.brightness?.length || curve.backingDb == null || curve.pianoBalanceDb == null)
      return false
  }
  return true
}

export function canReviewPerformance(data: Definition): data is VocalDraft {
  if (!automatic(data)) return false
  if (!data.sheet.nativeVersion) return !data.sheet.performanceVersion
  if (!enhancedKey(data)) return false
  const { performanceVersion, phrasing, expression } = data.sheet
  if (performanceVersion === 2 || performanceVersion === 3) {
    const notes = readPhrasing(phrasing, maxAudioSeconds)
    if (!notes || !Array.isArray(expression)) return false
    return (
      (performanceVersion === 2 && notes.some((_, i) => isolatedPeak(notes, i, expression))) ||
      checkVocalTurns(notes, expression, data.sheet.bpm)
    )
  }
  return !performanceVersion || performanceVersion === 1
}

async function identify(data: Definition, original: Blob, signal: AbortSignal, web = false) {
  signal.throwIfAborted()
  const eligible = web ? canReviewPerformance : canEnhance
  if (!eligible(data) || !original.size || original.size > maxAudioBytes)
    throw new Error('仅支持本次人声分轨生成的自动谱。')
  const notes = readPhrasing(data.sheet.phrasing, maxAudioSeconds)!
  const source = await fileKey(original, signal)
  const score = await fileKey(new Blob([JSON.stringify(notes)]), signal)
  return { data, source, score, notes }
}

// 网页内的复核只消费当前任务内存。跨文件交换时必须核对两个摘要。
function requireIdentity({ source, score }: Awaited<ReturnType<typeof identify>>) {
  if (!source || !score)
    throw new Error('当前页面无法核对文件，请用 HTTPS 打开音芽，或继续使用原谱。')
  return { source, score }
}

async function prepare(
  data: Definition,
  original: Blob,
  backing: Blob,
  signal: AbortSignal,
  web = false,
) {
  const originalScore = await identify(data, original, signal, web)
  const { notes } = originalScore
  const pcm = await recoverPcm(original, backing, signal)
  signal.throwIfAborted()
  if (!pcm || notes.at(-1)![1] > Math.ceil(pcm.byteLength / 2 / 22.05))
    throw new Error('人声与伴奏时长不一致，请继续使用原谱。')
  return { originalScore, notes, pcm }
}

export async function enhanceHere(
  data: Definition,
  original: Blob,
  backing: Blob,
  signal: AbortSignal,
) {
  const { originalScore, pcm } = await prepare(data, original, backing, signal, true)
  const { sheet } = originalScore.data
  if (sheet.performanceVersion === 2 || sheet.performanceVersion === 3) {
    const { notes } = originalScore
    // 已有实测力度的谱只听可疑片段。只有第二版遗留的异常跳高还需重新运行声部分析。
    if (
      sheet.performanceVersion === 2 &&
      notes.some((_, i) => isolatedPeak(notes, i, sheet.expression as unknown[]))
    ) {
      const task: EnhancementTask = { notes, pcm, mode: 'layers' }
      const rows = await runEnhancement(task, signal)
      return applyChanges(originalScore, rows, signal, { mode: 'peaks', pcm: task.pcm })
    }
    return applyChanges(originalScore, undefined, signal, { mode: 'turns', pcm })
  }
  // 只在网页自动复核时恢复被合并的字头。原谱、文件任务和它们的摘要保持不变。
  const { notes, curves } = splitVowels(
    pcm,
    originalScore.notes,
    sheet.expression as unknown[],
    sheet.bpm,
  )
  const voice = vocalStrokes(pcm, notes)
  const { nativeVersion, performanceVersion } = sheet
  const mode = performanceVersion === 1 ? 'layers' : nativeVersion ? 'timing' : 'performance'
  const task: EnhancementTask = { notes, pcm, mode }
  const changes = await runEnhancement(task, signal)
  return applyChanges(
    { ...originalScore, notes },
    changes,
    signal,
    { mode: 'full', voice, backing, pcm: task.pcm },
    curves,
  )
}

// v1 固定 22.05 kHz 单声道小端 PCM。文件只携带人声残差和音符，不包含原文件名、歌词或伴奏。
export async function makeTask(
  data: Definition,
  original: Blob,
  backing: Blob,
  signal: AbortSignal,
) {
  const { originalScore, notes, pcm } = await prepare(data, original, backing, signal)
  const { source, score } = requireIdentity(originalScore)
  const levels = await pianoLevels(notes, originalScore.data.sheet.expression, signal)
  signal.throwIfAborted()
  const header = [
    'NOTESPROUT-1',
    source,
    score,
    [notes.length, pcm.byteLength / 2].join(' '),
    ...notes.map((row, i) => [...row, levels[i]].join(' ')),
    '',
  ].join('\n')
  return new Blob([header, pcm], { type: 'application/octet-stream' })
}

const invalid = '增强结果不完整或超出调整范围，请重新处理任务。'

// 只有网页声部复核能把抢先跳到和声的键移回主线。检查两侧时值和音程，
// 文件任务的三列协议仍然只接受两半音以内或整八度的修正。
function resolvesLeap(notes: Phrasing, i: number, key: number) {
  if (i < 2 || i + 2 >= notes.length) return false
  const [start, end, from] = notes[i]!
  const left = notes[i - 1]!,
    right = notes[i + 1]!
  const jump = (k: number) => Math.max(Math.abs(left[2] - k), Math.abs(right[2] - k))
  return (
    end - start >= 165 &&
    start - left[1] <= 130 &&
    right[0] - end <= 130 &&
    Math.abs(from - key) <= 5 &&
    jump(from) >= 5 &&
    jump(key) <= Math.min(4, jump(from) - 2)
  )
}

function readChanges(rows: unknown, notes: Phrasing, timed: boolean, layers: boolean): Phrasing {
  if (!Array.isArray(rows) || rows.length !== notes.length) throw new Error(invalid)
  let previous = 0
  return notes.map(([start, end, midi, velocity], i) => {
    const row: unknown = rows[i]
    if (!Array.isArray(row) || row.length !== (timed ? 4 : 3) || !row.every(Number.isSafeInteger))
      throw new Error(invalid)
    const [key, touch, stop, attack = start] = row
    const distance = Math.abs(key - midi)
    if (
      key < 21 ||
      key > 108 ||
      (distance > 2 && distance !== 12 && !(timed && resolvesLeap(notes, i, key))) ||
      (layers && (!timed || touch !== velocity || attack !== start || stop !== end)) ||
      touch < 1 ||
      touch > 127 ||
      Math.abs(touch - velocity) > 10 ||
      attack < previous ||
      Math.abs(attack - start) > (timed && i > 0 ? 20 : 0) ||
      stop - attack < 30 ||
      stop < end - (timed && i + 1 < notes.length ? 37 : 0) ||
      stop > Math.min((notes[i + 1]?.[0] ?? end) + (timed ? 20 : 0), end + (timed ? 100 : 80)) ||
      (i === notes.length - 1 && stop !== end)
    )
      throw new Error(invalid)
    previous = stop
    return [attack, stop, key, touch]
  })
}

export async function applyResult(
  data: Definition,
  original: Blob,
  file: File,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!canEnhance(data) || !/\.nsresult$/i.test(file.name) || !file.size || file.size > 1024 * 1024)
    throw new Error('请选择本机工具生成的 .nsresult 结果文件。')
  const raw = await file.text()
  signal.throwIfAborted()
  let result: { version?: unknown; source?: unknown; score?: unknown; notes?: unknown }
  try {
    result = JSON.parse(raw)
  } catch {
    throw new Error(invalid)
  }
  if (result?.version !== 1) throw new Error('结果版本不匹配，请使用页面提供的工具重新处理。')
  const originalScore = await identify(data, original, signal)
  const { source, score } = requireIdentity(originalScore)
  if (source !== result.source || score !== result.score)
    throw new Error('这份结果与当前音频或原谱不匹配，请选择本次任务生成的结果。')
  return applyChanges(originalScore, result.notes, signal)
}

// 文件交换只允许 v1 的三列结果，网页可以另外返回落键时刻。
async function applyChanges(
  { data, source, score, notes }: Awaited<ReturnType<typeof identify>>,
  rows: unknown,
  signal: AbortSignal,
  performance?:
    | { mode: 'full'; voice: Stroke[]; backing: Blob; pcm: ArrayBuffer }
    | { mode: 'peaks' | 'turns'; pcm: ArrayBuffer },
  curves = data.sheet.expression as unknown[],
) {
  signal.throwIfAborted()
  const turnsOnly = performance?.mode === 'turns'
  const timed = turnsOnly || (!!performance && Array.isArray(rows) && rows[0]?.length === 4)
  const layers = data.sheet.performanceVersion === 1 || performance?.mode === 'peaks'
  const phrasing = turnsOnly ? notes : readChanges(rows, notes, timed, layers)
  if (performance?.mode === 'peaks') {
    for (const [i, original] of notes.entries()) {
      const key = phrasing[i]![2]
      const drop = original[2] - key
      if (!drop) continue
      if (
        !isolatedPeak(notes, i, curves) ||
        (drop !== 12 && (drop < 3 || drop > 5)) ||
        Math.max(Math.abs(notes[i - 1]![2] - key), Math.abs(notes[i + 1]![2] - key)) > 4
      ) {
        phrasing[i] = original
      }
    }
  }
  let pitchChanges = 0,
    touchChanges = notes.length - (data.sheet.phrasing as Phrasing).length
  const aligned = phrasing.map(([start, stop, key, touch], i) => {
    const [from, end, midi, velocity] = notes[i]!
    if (touch !== velocity || end !== stop || from !== start) touchChanges++
    if (key !== midi) pitchChanges++
    if (key === midi && end === stop && from === start) return curves[i]
    // 曲线按原唱时间对齐。延长时只沿用本键的首尾，不借用相邻字的表情。
    const curve = readExpression(curves[i], end - from)
    if (!curve) return curves[i]
    const count = Math.ceil((stop - start) / (curve.step * 1000))
    const shift = Math.round((start - from) / (curve.step * 1000))
    const extend = (values: number[]) =>
      Array.from(
        { length: count },
        (_, j) => values[Math.max(0, Math.min(values.length - 1, j + shift))]!,
      )
    // 纠八度时整条曲线也应移到目标八度。小音程只移除曲线中确实存在的偏移，
    // 避免原本平直的音因换键被反向弯回旧键。
    const center = [...curve.cents].sort((a, b) => a - b)[Math.floor(curve.cents.length / 2)]!
    const offset =
      Math.abs(key - midi) === 12 || (key - midi) * center <= 0
        ? 0
        : Math.sign(center) * Math.min(Math.abs(center), Math.abs(key - midi) * 100)
    return {
      ...curve,
      levels: extend(curve.levels),
      brightness: curve.brightness && extend(curve.brightness),
      cents: extend(curve.cents.map((c) => Math.max(-350, Math.min(350, c - offset)))),
    }
  })
  let expression = aligned
  const calibration: string[] = []
  // 只校准这次新生成的自动谱。已有实测补偿的旧曲和文件任务保持原样。
  if (timed && performance?.mode === 'full' && !layers) {
    const { voice, backing } = performance
    const samples = await readBacking(backing)
    const hear = async (curves: unknown[]) => {
      signal.throwIfAborted()
      return pianoStrokes(phrasing, curves, notes, signal, samples)
    }
    expression = applyDynamics(phrasing, aligned, voice, await hear(aligned))
    if (samples) {
      expression = applyDynamics(phrasing, expression, voice, await hear(expression), true)
      // 主动重新识别时，落键可能相同但实测校准已变化。保留旧谱和
      // 文件任务的标识；同一版本的重复识别仍指向同一份结果。
      calibration.push('piano-strokes-v2')
    }
  }
  signal.throwIfAborted()
  const reviewed =
    timed && performance
      ? await vocalTurns(performance.pcm, phrasing, expression, data.sheet.bpm, signal)
      : { notes: phrasing, curves: expression, changes: 0 }
  touchChanges += reviewed.changes
  signal.throwIfAborted()
  const identity = [source, score, reviewed.notes, ...calibration]
  const sections =
    pitchChanges || touchChanges
      ? reviewedSections(data.sheet, reviewed.notes)
      : data.sheet.sections
  const nativeKey = await fileKey(new Blob([JSON.stringify(identity)]), signal)
  return {
    data: {
      ...data,
      sheet: {
        ...data.sheet,
        nativeVersion: 1,
        ...(timed && { performanceVersion: 4 }),
        nativeKey,
        phrasing: reviewed.notes,
        expression: reviewed.curves,
        sections,
      },
    },
    pitchChanges,
    touchChanges,
  }
}
