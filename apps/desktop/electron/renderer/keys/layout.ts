import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { useInstrument as useStandardInstrument } from '../../../src/piano/session/useInstrument'
import {
  keyRow,
  layoutScore,
  maxRange,
  minRange,
  resolveKey,
  type Key,
  type Layout,
} from './mapping'

const preference = 'notesprout.desktop.keyboard'
let layout: Layout | undefined
const listeners = new Set<() => void>()

function current(): Layout {
  if (!layout) {
    try {
      layout = localStorage.getItem(preference) === 'easy' ? 'easy' : 'pro'
    } catch {
      layout = 'pro'
    }
  }
  return layout
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

export const useLayout = () => useSyncExternalStore(subscribe, current)
export function saveLayout(next: Layout) {
  try {
    localStorage.setItem(preference, next)
  } catch {
    return false
  }
  layout = next
  listeners.forEach((notify) => notify())
  return true
}

type Info = { layout: Layout; octave: number; guided: boolean; preview?: boolean }
export type Mapped = Key[] & { position: Info }
function row(layout: Layout, octave: number, guided: boolean): Mapped {
  return Object.assign(keyRow(layout, octave), { position: { layout, octave, guided } })
}

// 键盘移区与音色面板的全曲移调独立。开始演奏使用谱面预排，结束时恢复手弹区。
export function useInstrument(...args: Parameters<typeof useStandardInstrument>) {
  const base = useStandardInstrument(...args)
  const mode = useLayout()
  const raw = args[0]
  const [manual, setManual] = useState<{ raw: typeof raw; mode: Layout; octave: number }>()
  const home = mode === 'easy' ? 0 : base.octave
  const octave = manual?.raw === raw && manual.mode === mode ? manual.octave : home
  const score = useMemo(() => layoutScore(base.score, mode, home), [base.score, mode, home])
  const manualKeys = useMemo(() => row(mode, octave, false), [mode, octave])
  const automatic = useMemo(
    () =>
      Array.from({ length: maxRange(mode) - minRange + 1 }, (_, index) =>
        row(mode, index + minRange, true),
      ),
    [mode],
  )
  const shift = useCallback(
    (delta: number) => {
      if (delta === 0) return setManual(undefined)
      setManual((old) => {
        const current = old?.raw === raw && old.mode === mode ? old.octave : home
        const next = current + delta
        return next < minRange || next > maxRange(mode) ? old : { raw, mode, octave: next }
      })
    },
    [raw, mode, home],
  )
  return {
    ...base,
    score,
    octave,
    shift,
    mapped(at: number, running: boolean, hasGuide: boolean) {
      if (!running && !hasGuide) return manualKeys
      const keys = automatic[at - minRange]!
      // 选了起点仍能改布局，不影响已选的起点或预排的换区。
      return running
        ? keys
        : Object.assign([...keys], { position: { ...keys.position, preview: true } })
    },
  }
}

export function desktopKey(
  event: KeyboardEvent,
  keys: Key[],
  performing: boolean,
  shift: (delta: number) => void,
  input: (source: string, midi?: number, physical?: boolean) => void,
) {
  const { layout, guided } = (keys as Mapped).position
  const key = resolveKey(layout, event.code, event.shiftKey)
  if (!key) return
  event.preventDefault()
  if (key.delta !== undefined) {
    if (!guided) shift(key.delta)
    return
  }
  const midi = keys.find((k) => k.code === key.source)?.midi
  if (midi !== undefined || performing) input(key.source, midi, performing)
}
