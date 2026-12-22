import loop from '../assets/tenor-loop.wav?inline'
import type { Tone } from './timbres'

// VCSL (CC0) 次中音萨克斯 D3 延音，重采样到每周期 100 帧并交叉淡化循环点。
// 随包内联的固定单声道 PCM16，24 kHz。只在首次使用该音色时解包。
const loops = new WeakMap<BaseAudioContext, AudioBuffer>()
function tenor(context: BaseAudioContext) {
  const hit = loops.get(context)
  if (hit) return hit
  const bytes = atob(loop.slice(loop.indexOf(',') + 1))
  const data = new DataView(Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer, 44)
  const audio = context.createBuffer(1, data.byteLength / 2, 24000)
  const mono = audio.getChannelData(0)
  for (let i = 0; i < mono.length; i++) mono[i] = data.getInt16(i * 2, true) / 32768
  loops.set(context, audio)
  return audio
}

export function instrument(context: BaseAudioContext, tone: Tone, wave: PeriodicWave) {
  if (tone === 'saxophone' && context.createBufferSource) {
    const source = context.createBufferSource()
    source.buffer = tenor(context)
    source.loop = true
    return { source, hz: source.playbackRate, unit: 240 }
  }
  const source = context.createOscillator()
  source.setPeriodicWave(wave)
  return { source, hz: source.frequency, unit: 1 }
}
