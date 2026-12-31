import { maxDistance, validRecording, type Recording } from './preview/previewRequest'
import { isPiano, profile } from './piano'

export type Slot = { key: number; layer: number; take?: number }
export type SampleEntry = Recording & Slot
export type Layout<T> = Map<number, T[][]>
export type BankMode = 'layers' | 'rotate' | 'keyUp'
export type BankUpdate =
  | { type: 'begin' | 'cancel'; token: number }
  | { type: 'apply'; token: number; mode?: BankMode }
  | { type: 'sample'; token: number; value: SampleEntry }

type NativeBank = {
  stage(samples: Uint8Array, frames: number, channels: number, hz: number): number
  discard(): void
  swap(profile: number): number
}

type Loaded = Slot & { index: number; frames: number }

export function insert<T extends Slot>(bank: Layout<T>, item: T) {
  const row = bank.get(item.key) ?? []
  const takes = row.find((group) => group[0]!.layer === item.layer) ?? []
  if (takes.some((sample) => (sample.take ?? 1) === (item.take ?? 1))) return false
  if (!takes.length) row.push(takes)
  takes.push(item)
  takes.sort((a, b) => (a.take ?? 1) - (b.take ?? 1))
  row.sort((a, b) => a[0]!.layer - b[0]!.layer)
  bank.set(item.key, row)
  return true
}

// 各音高只使用实际拥有的档位。按轻到重排列，不要求档号连续。
// 试听和实时演奏共用这条规则，音域之外沿用内置钢琴。
export function pick<T extends Slot>(
  bank: Layout<T>,
  midi: number,
  touch: number,
  turns?: Map<number, number>,
) {
  for (let gap = 0; gap <= maxDistance; gap++) {
    const row = bank.get(midi - gap) ?? bank.get(midi + gap)
    if (!row) continue
    const takes =
      row[Math.min(row.length - 1, Math.floor((Math.max(0, touch) / 128) * row.length))]!
    if (!turns || takes.length === 1) return takes[0]
    // 相邻按键可能借用同一组录音，轮次仍按实际琴键和力度档独立计数。
    const id = midi * 16 + takes[0]!.layer - 1
    const next = turns.get(id) ?? 0
    turns.set(id, (next + 1) % takes.length)
    return takes[next]
  }
}

export function available(offset: number, midi: number, key: number, frames: number) {
  return offset * 24000 * 2 ** ((midi - key) / 12) < frames
}

export function liveSamples(addon: NativeBank, setProfile: (bits: number) => boolean) {
  let installed: Layout<Loaded> | undefined
  let pending: Layout<Loaded> | undefined
  let turns: Map<number, number> | undefined
  let releaseOnly = false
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
      const { mode = 'layers' } = event
      if (!['layers', 'rotate', 'keyUp'].includes(mode)) return discard()
      const rows = [...pending.values()]
      const ok =
        mode === 'keyUp'
          ? rows.length &&
            rows.every(
              (row) => row.length === 1 && row[0]!.length === 1 && row[0]![0]!.frames <= 8400,
            )
          : rows.some((row) =>
              mode === 'rotate' ? row.some((takes) => takes.length > 1) : row.length > 1,
            )
      if (!ok || !addon.swap(mode === 'keyUp' ? 4 : 0)) return discard()
      releaseOnly = mode === 'keyUp'
      turns = mode === 'rotate' ? new Map() : undefined
      installed = pending
      pending = undefined
      token = 0
      return true
    }
    if (event.type !== 'sample' || !validRecording(event.value)) return discard()
    const { key, pcm, channels, layer, take = 1 } = event.value
    if (!Number.isInteger(layer) || layer < 1 || layer > 16) return discard()
    if (!Number.isInteger(take) || take < 1 || take > 8) return discard()
    const frames = pcm.length / (channels * 2)
    const index = addon.stage(pcm, frames, channels, 440 * 2 ** ((key - 69) / 12))
    if (index < 0 || !insert(pending, { key, layer, take, index, frames })) return discard()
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
      turns = undefined
      return true
    },
    reset() {
      turns?.clear()
    },
    lookup(midi: number, touch: number, offset: number) {
      if (!installed || releaseOnly) return
      const sample = pick(installed, midi, touch, turns)
      if (sample && available(offset, midi, sample.key, sample.frames)) return sample.index
    },
  }
}
