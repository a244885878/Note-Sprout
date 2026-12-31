import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('../../../../src/transcribe/pipeline/vocalScore', () => ({
  draft: ({ voice }: { voice: Float32Array }) => {
    vi.advanceTimersByTime(voice[0] ?? 0)
    return { line: [{ start: 2, end: 2.2, midi: 60 }], bpm: 120 }
  },
  vocalScore: ({ detected, voiceModel, harmonyModel }: Record<string, ArrayLike<number>>) => ({
    pitch: !!detected,
    first: !!voiceModel?.[0],
    last: !!voiceModel?.[1],
    intro: !!harmonyModel?.[0],
  }),
}))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('postMessage', vi.fn())
  vi.stubGlobal('onmessage', undefined)
  await import('../../../../src/transcribe/pipeline/vocal.worker')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

async function transcribe(mode: string, elapsed?: number, verify = true) {
  vi.stubEnv('MODE', mode)
  const data = {
    detector: new URL('./detector.mjs', import.meta.url).href,
    voice: elapsed === undefined ? new Float32Array(0) : Float32Array.of(elapsed),
    harmony: new Float32Array(verify ? 1 : 0),
  }
  const dispatch: (event: MessageEvent) => unknown = globalThis.onmessage!
  await dispatch(new MessageEvent('message', { data }))
  expect(postMessage).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  return vi.mocked(postMessage).mock.calls[0]![0].sheet
}

test.each([0, 19000, 24000])('客户端初稿用时 %i ms 后，整首仍使用相同的键位证据', async (ms) => {
  expect(await transcribe('desktop', ms)).toEqual({
    pitch: true,
    first: true,
    last: true,
    intro: true,
  })
})

test('网页仍共用原来的等待预算，超时保留已完成的基频分析', async () => {
  expect(await transcribe('production', 24000)).toEqual({
    pitch: true,
    first: false,
    last: false,
    intro: false,
  })
})

test('客户端缺少复核模型时保留基频分析', async () => {
  expect(await transcribe('desktop', 0, false)).toEqual({
    pitch: true,
    first: false,
    last: false,
    intro: false,
  })
})

test('客户端缺少基频模型时仍可生成初稿', async () => {
  expect(await transcribe('desktop')).toEqual({
    pitch: false,
    first: false,
    last: false,
    intro: false,
  })
})
