import { useCallback, useMemo, useState } from 'react'
import { minOctave, maxOctave } from '@notesprout/music-theory'
import type { Song } from '../../library/catalog/catalog'
import { performanceScore } from '../../library/score/performanceScore'
import type { ScoreData } from '../../library/score/score'
import { recommendScore, readChoice, saveChoice, type RangeChoice } from '../tones/recommendation'
import type { Tone } from '../tones/timbres'
import { applyRange, availableRegisters, transpose } from '../demo/fingering'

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
  const base = clamp((recommendation?.octave ?? 0) - home)
  const bounds = useMemo(() => availableRegisters(raw, base), [raw, base])
  const requested = manual?.register ?? home
  const register = bounds.includes(requested) ? requested : home
  const semitones = manual?.semitones ?? 0
  const octave = manual?.octave ?? recommendation?.octave ?? 0
  const score = useMemo(() => {
    // 始终从原谱移调，不叠加上一次操作，也不改动原曲或歌词时间。
    const view = performanceScore(transpose(raw, register, semitones, manual ? 'fold' : 'strict'))
    const followPhrase = chords && !manual && !preset && !!view.pianoPedal
    return recommendation || manual ? applyRange(view, octave, followPhrase) : view
  }, [recommendation, manual, raw, register, octave, semitones, chords, preset])
  const update = useCallback(
    (next?: RangeChoice) => {
      setManual(next)
      if (id) saveChoice(id, next)
    },
    [id],
  )
  const tune = useCallback(
    (target: number, amount: number) => {
      // 连点半音键时，满十二个半音自然进到下一八度。
      const next = target + Math.trunc(amount / 12)
      const steps = amount % 12
      if (!bounds.includes(next)) return
      if (next === home && !steps) return update()
      update({
        register: next,
        octave: clamp(base + next),
        ...(steps ? { semitones: steps } : {}),
      })
    },
    [bounds, base, home, update],
  )
  const shift = useCallback(
    (direction: number) => tune(direction ? register + direction : home, semitones),
    [home, register, tune, semitones],
  )
  const tuning = useMemo(
    () => ({
      semitones,
      canLower: semitones > -11 || bounds.includes(register - 1),
      canRaise: semitones < 11 || bounds.includes(register + 1),
      change: (steps: number) => tune(register, steps),
    }),
    [semitones, register, bounds, tune],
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
