import { maxDistance, validRecording, type Recording } from './previewRequest'
import { isPiano, profile } from './piano'

export type SampleEntry = Recording & { layer: number }
export type BankUpdate =
  | { type: 'begin' | 'cancel' | 'apply'; token: number }
  | { type: 'sample'; token: number; value: SampleEntry }

type NativeBank = {
  stage(samples: Uint8Array, frames: number, channels: number, hz: number): number
  discard(): void
  swap(profile: number): number
}

type Loaded = { key: number; layer: number; index: number; frames: number }

// 各音高只使用实际拥有的档位。按轻到重排列，不要求档号连续。
// 试听和实时演奏共用这条规则，音域之外沿用内置钢琴。
export function pick<T>(bank: Map<number, T[]>, midi: number, touch: number) {
  for (let gap = 0; gap <= maxDistance; gap++) {
    const row = bank.get(midi - gap) ?? bank.get(midi + gap)
    if (row)
      return row[Math.min(row.length - 1, Math.floor((Math.max(0, touch) / 128) * row.length))]
  }
}

export function available(offset: number, midi: number, key: number, frames: number) {
  return offset * 24000 * 2 ** ((midi - key) / 12) < frames
}

export function liveSamples(addon: NativeBank, setProfile: (bits: number) => boolean) {
  let installed: Map<number, Loaded[]> | undefined
  let pending: Map<number, Loaded[]> | undefined
  let token = 0
  function discard() {
    addon.discard()
    pending = undefined
    token = 0
    return false
  }
  function update(event: BankUpdate) {
    if (!event || !Number.isSafeInteger(event.token) || event.token <= 0) return false
    if (event.type === 'begin') {
      discard()
      token = event.token
      pending = new Map()
      return true
    }
    if (!pending || event.token !== token) return false
    if (event.type === 'cancel') {
      discard()
      return true
    }
    if (event.type === 'apply') {
      if (![...pending.values()].some((row) => row.length > 1) || !addon.swap(0)) return discard()
      installed = pending
      pending = undefined
      token = 0
      return true
    }
    if (event.type !== 'sample' || !validRecording(event.value)) return discard()
    const { key, pcm, channels, layer } = event.value
    if (!Number.isInteger(layer) || layer < 1 || layer > 16) return discard()
    const row = pending.get(key) ?? []
    if (row.some((sample) => sample.layer === layer)) return discard()
    const frames = pcm.length / (channels * 2)
    const index = addon.stage(pcm, frames, channels, 440 * 2 ** ((key - 69) / 12))
    if (index < 0) return discard()
    row.push({ key, layer, index, frames })
    pending.set(
      key,
      row.sort((a, b) => a.layer - b.layer),
    )
    return true
  }
  return {
    update,
    select(name: unknown) {
      if (!isPiano(name)) return false
      discard()
      const bits = profile(name)
      if (!installed) return setProfile(bits)
      if (!addon.swap(bits)) return false
      installed = undefined
      return true
    },
    lookup(midi: number, touch: number, offset: number) {
      if (!installed) return
      const sample = pick(installed, midi, touch)
      if (sample && available(offset, midi, sample.key, sample.frames)) return sample.index
    },
  }
}
