import { useCallback, useMemo, useState } from 'react'
import { minOctave, maxOctave } from '@notesprout/music-theory'
import type { Song } from '../library/catalog'
import { performanceScore } from '../library/performanceScore'
import type { ScoreData } from '../library/score'
import { recommendScore, readChoice, saveChoice, type RangeChoice } from './recommendation'
import type { Tone } from './timbres'
import { applyRange, fits, transpose } from './fingering'

const clamp = (n: number) => Math.max(minOctave, Math.min(maxOctave, n))

// 普通曲目共用音色。指弹预设单独保留本次选曲期间的手动调整。
export function useInstrument(
  raw: ScoreData,
  id: string | undefined,
  chords: boolean,
  preset?: Song['preset'],
) {
  const recommendation = useMemo(
    () => (id || preset ? recommendScore(raw, chords, preset) : undefined),
    [raw, chords, id, preset],
  )
  const preferredTone = preset && recommendation?.tone
  const [tone, setTone] = useState<Tone>('piano')
  const [presetTone, setPresetTone] = useState<Tone>()
  const [manual, setManual] = useState<RangeChoice>()
  const home = recommendation?.register ?? 0
  const requested = manual?.register ?? home
  const semitones = useMemo(() => {
    const steps = manual?.semitones ?? 0
    return fits(raw, requested, steps) ? steps : 0
  }, [manual, raw, requested])
  const bounds = useMemo(() => [-1, 0, 1].filter((n) => fits(raw, n, semitones)), [raw, semitones])
  const register = bounds.includes(requested) ? requested : home
  const octave = manual?.octave ?? recommendation?.octave ?? 0
  const score = useMemo(() => {
    // 始终从原谱移调，不叠加上一次操作，也不改动原曲或歌词时间。
    const view = performanceScore(transpose(raw, register, semitones))
    return recommendation || manual ? applyRange(view, octave) : view
  }, [recommendation, manual, raw, register, octave, semitones])
  const update = useCallback(
    (next?: RangeChoice) => {
      setManual(next)
      if (id) saveChoice(id, next)
    },
    [id],
  )
  const tune = useCallback(
    (next: number, steps: number) => {
      if (Math.abs(steps) > 6 || !fits(raw, next, steps)) return
      if (next === home && !steps) return update()
      update({
        register: next,
        octave: clamp((recommendation?.octave ?? 0) + next - home),
        ...(steps ? { semitones: steps } : {}),
      })
    },
    [raw, recommendation, home, update],
  )
  const shift = useCallback(
    (direction: number) => tune(direction ? register + direction : home, semitones),
    [home, register, tune, semitones],
  )
  const tuning = useMemo(
    () => ({
      semitones,
      canLower: semitones > -6 && fits(raw, register, semitones - 1),
      canRaise: semitones < 6 && fits(raw, register, semitones + 1),
      change: (steps: number) => tune(register, steps),
    }),
    [semitones, register, raw, tune],
  )
  return {
    score,
    recommendation,
    automaticRange: !!recommendation && !manual,
    bounds,
    register,
    octave,
    tuning,
    tone: preferredTone ? (presetTone ?? preferredTone) : tone,
    shift,
    select(nextId?: string) {
      setManual(nextId ? readChoice(nextId) : undefined)
      setPresetTone(undefined)
    },
    setTone: preferredTone ? setPresetTone : setTone,
    applyRecommendation() {
      if (!recommendation) return
      if (preferredTone) setPresetTone(undefined)
      else setTone(recommendation.tone)
      update()
    },
    setRegister: (next: number) => tune(next, semitones),
  }
}
