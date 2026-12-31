import { draft, vocalScore, instrumentalScore, type Stems } from './vocalScore'
import {
  principal,
  isolatedInstrument,
  instrumentalTempo,
  type Played,
} from '../instrument/principal'
import { analysisRate } from '../pitch/pitch'
import { estimateTempo } from '../rhythm/tempo'
import { preludeBars } from '../instrument/intro'
import { verificationRanges, type Span } from '../pitch/keyEvidence'
import { analysisVersion } from './version'
import { tonalPrior } from '../arrangement/harmony'
import type { PitchResources, RetryProgress } from './resources'

type Input = Stems & {
  detector: string
  resources?: PitchResources
  retry?: boolean
  backing?: { bed: Int16Array; center?: Int16Array; wav: ArrayBuffer; auto: boolean }
}

type Detector = {
  estimate: (
    pcm: Float32Array,
    deadline: number,
    instrumental: boolean,
    resources?: PitchResources,
  ) => Promise<Float32Array>
  verifyKeys: (
    voice: Float32Array,
    harmony: Float32Array,
    singing: Span[],
    instrumental: Span[],
    deadline: number,
    resources?: PitchResources,
  ) => Promise<Pick<Stems, 'voiceModel' | 'harmonyModel'>>
}

type Isolation = {
  focus: (pcm: Float32Array, stereo: Int16Array) => Float32Array
  subtractLead: (
    wav: ArrayBuffer,
    stereo: Int16Array,
    notes: Played[],
    flexible: boolean,
    center?: Int16Array,
  ) => ArrayBuffer
}

async function instrument(data: Input, backing: NonNullable<Input['backing']>, source: string) {
  const { bed, wav, auto } = backing
  const { voice, harmony, rhythm, bass } = data
  const pcm = harmony.map((sample, index) => sample + voice[index]!)
  const path = new URL('instrumental.mjs?v=2', source).href
  const detector: Detector = await import(/* @vite-ignore */ source)
  const isolation: Isolation = await import(/* @vite-ignore */ path)
  const focus = isolation.focus(pcm, bed)
  // 先从较清楚的声像追踪连续基频，复音键位则在完整声部上判断。
  // 全曲主奏依赖完整结果，不能用只分析到一半的窗口生成剩余部分。
  const detected = await detector.estimate(focus, Infinity, true, data.resources)
  globalThis.postMessage({ progress: 98 })
  const seconds = pcm.length / analysisRate
  const { harmonyModel } = await detector.verifyKeys(
    voice,
    pcm,
    [],
    [[0, seconds]],
    Infinity,
    data.resources,
  )
  if (!harmonyModel) throw new Error('主奏识别资源不可用')
  const solo = isolatedInstrument(pcm, rhythm, bass, harmonyModel)
  const ensemble = solo ? undefined : { mix: pcm, foreground: voice }
  const { notes, distinct, flexible } = principal(focus, harmonyModel, detected, ensemble)
  if (notes.length < 2 || (auto && !distinct)) {
    globalThis.postMessage({ error: 'uncertain' })
    return
  }
  if (solo) {
    globalThis.postMessage({ melody: { notes, duration: seconds, bpm: estimateTempo(notes) } })
    return
  }
  globalThis.postMessage({ progress: 99 })
  const bpm = instrumentalTempo(pcm, rhythm, notes)
  const audio = isolation.subtractLead(wav, bed, notes, flexible, backing.center)
  const sheet = instrumentalScore(data, bpm, notes)
  globalThis.postMessage({ sheet, wav: audio }, { transfer: [audio] })
}

async function optional<T>(fn: () => Promise<T>, ms: number) {
  if (ms <= 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Infinity 不能传给 setTimeout，计时器溢出会让完整分析立即回退。
    if (ms === Infinity) return await fn()
    return await Promise.race([
      fn(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
      }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

globalThis.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    if (data.retry) {
      const url = new URL('../model.mjs?v=3', data.detector).href
      const { retryPitch } = await import(/* @vite-ignore */ url)
      data.resources = await retryPitch((value: RetryProgress) => globalThis.postMessage(value))
    }
    // 网页共用等待预算。桌面端由创建 Worker 的线程负责取消和超时，
    // 避免忙时把未复核的尾段当成没有起音。缺少模型时仍可回退。
    const deadline = import.meta.env.MODE === 'desktop' ? Infinity : performance.now() + 20000
    const source = data.detector + '?v=' + analysisVersion + '&resources=1'
    if (data.backing) {
      await instrument(data, data.backing, source)
      return
    }
    const result = await optional(async () => {
      const detector: Detector = await import(/* @vite-ignore */ source)
      return {
        detector,
        detected: await detector.estimate(data.voice, deadline, false, data.resources),
      }
    }, deadline - performance.now())
    data.detected = result?.detected
    const take = draft(data)
    if (result && take.line.length) {
      const step = 30 / take.bpm
      const opening = preludeBars(data.voice, take.line, step) * step * 8
      const { singing, instrumental } = verificationRanges(
        take.line,
        take.bpm,
        opening,
        tonalPrior(take.line),
      )
      if (singing.length || instrumental.length) {
        const maps = await optional(
          () =>
            result.detector.verifyKeys(
              data.voice,
              data.harmony,
              singing,
              instrumental,
              deadline,
              data.resources,
            ),
          deadline - performance.now(),
        )
        if (maps) Object.assign(data, maps)
      }
    }
    globalThis.postMessage({ sheet: vocalScore(data, take) })
  } catch {
    globalThis.postMessage({ error: data.backing ? 'model' : 'voice' })
  }
}
