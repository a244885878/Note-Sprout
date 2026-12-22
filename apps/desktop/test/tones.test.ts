import { afterEach, expect, test, vi } from 'vitest'
import { createSynth, toneLabels, type Tone } from '../src/piano/sound'
import { timbres, toneFamilies } from '../src/piano/timbres'

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
  setTargetAtTime: vi.fn(),
})

const connect = <T>(node: T) => node
const oscillator = () => ({
  frequency: param(),
  detune: param(),
  setPeriodicWave: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  connect,
})

// 记录 Web Audio 的调度指令，验证所有附加振荡器与主音同时起停。
function instrument(tone: Tone) {
  const nodes: ReturnType<typeof oscillator>[] = []
  const context = {
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    createBiquadFilter: () => ({ frequency: param(), connect }),
    createGain: () => ({ gain: param(), connect }),
    createDynamicsCompressor: () => ({ connect }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(8) }),
    createPeriodicWave: (_real: Float32Array, sine: Float32Array) => sine,
    createOscillator: () => {
      const osc = oscillator()
      nodes.push(osc)
      return osc
    },
  }
  vi.stubGlobal('AudioContext', function () {
    return context
  })
  return { nodes, context, synth: createSynth(tone) }
}
afterEach(() => vi.unstubAllGlobals())

test('分类菜单覆盖每个音色且不重复', () => {
  const keys = toneFamilies.flatMap((family) => family.tones)
  expect(keys.sort()).toEqual(Object.keys(toneLabels).sort())
  expect(new Set(keys.map((key) => timbres[key].partials.join(','))).size).toBe(keys.length)
})

test('所有音色保留 A4 音高，松开时主音与泛音、揉弦、颤音一起释放', () => {
  for (const tone of toneFamilies.flatMap(({ tones }) => tones)) {
    const { nodes, synth, context } = instrument(tone)
    const release = synth.playKey(69)
    expect(nodes[0]!.frequency.value).toBe(440)
    context.currentTime = 0.25
    release()
    for (const node of nodes) {
      expect(node.start).toHaveBeenCalledExactlyOnceWith(0)
      expect(node.stop).toHaveBeenLastCalledWith(0.37)
    }
  }
})

test('更换音色只重排未来的音，暂停时不会留下预排泛音', () => {
  const { nodes, synth } = instrument('organ')
  synth.playKey(60)
  const cancel = synth.play(69, 0.35, 1.1, 70, 0.2)
  synth.changeTone('vibraphone')
  expect(nodes[0]!.stop).toHaveBeenCalledExactlyOnceWith(60)
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(0)
  expect(nodes.slice(2)).toHaveLength(3)
  cancel()
  for (const node of nodes.slice(2)) {
    expect(node.start).toHaveBeenCalledExactlyOnceWith(0.35)
    expect(node.stop).toHaveBeenLastCalledWith(0)
  }
  synth.changeTone('cello')
  expect(nodes).toHaveLength(5)
})

test('高音区跳过超出频带的敲击泛音，管乐按谱面时值收音', () => {
  const { nodes, synth } = instrument('epiano')
  synth.playKey(108)
  expect(nodes).toHaveLength(1)
  synth.changeTone('trumpet')
  synth.play(69, 1, 2, 80, 0.32)
  expect(nodes[1]!.stop).toHaveBeenCalledExactlyOnceWith(1.35)
})
