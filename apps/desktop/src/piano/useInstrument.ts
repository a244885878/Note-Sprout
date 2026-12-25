import { useCallback, useMemo, useState } from 'react'
import { minOctave, maxOctave } from '@notesprout/music-theory'
import { performanceScore } from '../library/performanceScore'
import type { ScoreData } from '../library/score'
import { recommendScore, readChoice, saveChoice, type RangeChoice } from './recommendation'
import type { Tone } from './timbres'
import { applyRange, fits, transpose } from './fingering'

const clamp = (n: number) => Math.max(minOctave, Math.min(maxOctave, n))

// 普通曲目共用本次演奏室的音色。指定乐器的预设单独保存本次选曲期间的手动调整。
export function useInstrument(
  raw: ScoreData,
  id: string | undefined,
  chords: boolean,
  preferredTone?: Tone,
) {
  const recommendation = useMemo(
    () => (id ? recommendScore(raw, chords) : undefined),
    [raw, chords, id],
  )
  const [tone, setTone] = useState<Tone>('piano')
  const [presetTone, setPresetTone] = useState<Tone>()
  const [defaults, setDefaults] = useState<RangeChoice>({ octave: 0 })
  const [manual, setManual] = useState<RangeChoice>()
  const choice = manual ?? recommendation ?? defaults
  const { octave } = choice
  const bounds = useMemo(() => [-1, 0, 1].filter((n) => fits(raw, n)), [raw])
  const register = bounds.includes(choice.register ?? 0) ? (choice.register ?? 0) : 0
  const score = useMemo(() => {
    const view = performanceScore(transpose(raw, register))
    return id ? applyRange(view, octave) : view
  }, [id, raw, register, octave])
  const update = useCallback(
    (next?: RangeChoice) => {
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
      if (next !== octave) update({ octave: next, register })
    },
    [recommendation, register, octave, update],
  )
  return {
    score,
    recommendation,
    automaticRange: !!recommendation && !manual,
    bounds,
    register,
    octave,
    tone: preferredTone ? (presetTone ?? preferredTone) : tone,
    shift,
    select(nextId?: string) {
      setManual(nextId ? readChoice(nextId) : undefined)
      setPresetTone(undefined)
    },
    setTone: preferredTone ? setPresetTone : setTone,
    applyRecommendation() {
      if (!recommendation) return
      setTone(recommendation.tone)
      update()
    },
    setRegister: (next: number) =>
      update({ register: next, octave: clamp(octave + next - register) }),
  }
}
