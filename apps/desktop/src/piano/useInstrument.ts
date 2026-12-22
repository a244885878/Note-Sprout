import { useCallback, useMemo, useState } from 'react'
import { minOctave, maxOctave } from '@notesprout/music-theory'
import type { ScoreData } from '../library/score'
import { recommendScore, readChoice, saveChoice, type Choice } from './recommendation'
import { applyRange, fits, transpose } from './fingering'

const clamp = (n: number) => Math.max(minOctave, Math.min(maxOctave, n))

// 自动模式直接使用当前示范轨的分析结果。旧歌恢复人声后会更新推荐，不能覆盖手选。
export function useInstrument(raw: ScoreData, id: string | undefined, chords: boolean) {
  const recommendation = useMemo(
    () => (id ? recommendScore(raw, chords) : undefined),
    [raw, chords, id],
  )
  const [defaults, setDefaults] = useState<Choice>({ tone: 'piano', octave: 0 })
  const [manual, setManual] = useState<Choice>()
  const choice = manual ?? recommendation ?? defaults
  const { tone, octave } = choice
  const bounds = useMemo(() => [-1, 0, 1].filter((n) => fits(raw, n)), [raw])
  const register = bounds.includes(choice.register ?? 0) ? (choice.register ?? 0) : 0
  const score = useMemo(
    () => (id ? applyRange(transpose(raw, register), octave) : raw),
    [id, raw, register, octave],
  )
  const update = useCallback(
    (next?: Choice) => {
      if (id) {
        setManual(next)
        saveChoice(id, next)
      } else if (next) setDefaults(next)
    },
    [id],
  )
  const shift = useCallback(
    (from: number, direction: number) => {
      const home = (recommendation?.octave ?? 0) + register - (recommendation?.register ?? 0)
      const next = clamp(direction ? from + direction : home)
      if (next !== octave) update({ tone, octave: next, register })
    },
    [recommendation, register, octave, tone, update],
  )
  return {
    score,
    recommendation,
    automatic: !!recommendation && !manual,
    bounds,
    register,
    octave,
    tone,
    shift,
    select: (nextId?: string) => setManual(nextId ? readChoice(nextId) : undefined),
    restore: () => update(),
    setTone: (next: Choice['tone']) => update({ tone: next, octave, register }),
    setRegister: (next: number) =>
      update({ tone, register: next, octave: clamp(octave + next - register) }),
  }
}
