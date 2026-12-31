import { voicings, type Harmony, type Arrangement } from '../../library/score/arrangement'

type Part = 'kick' | 'snare' | 'hat' | 'bass' | 'chord'
export type Hit = { part: Part; midi: number; level: number; slots: number; delay: number }

// 乐队和谱面共用八分音符位置。弹唱时让出中频，保留节奏组，和声改成长音。
export function arrangeBand(harmony: Harmony[], arrangement: Arrangement) {
  return harmony.flatMap(({ chords, chorus }, bar) =>
    Array.from({ length: 8 }, (_, i) => {
      const ending = bar === harmony.length - 1
      const hits: Hit[] = []
      if (ending && i > 0) return hits
      const chord = voicings[chords[i < 4 ? 0 : 1]]
      const add = (part: Part, level: number, midi = 0, slots = 1, delay = 0) =>
        hits.push({ part, level, midi, slots, delay })
      if (i === 0 || i === 4 || (chorus && i === 5)) add('kick', i === 5 ? 0.46 : 0.88)
      if (i === 2 || i === 6) add('snare', chorus ? 0.83 : 0.54)
      if (!ending) add('hat', i % 2 ? 0.34 : i % 4 ? 0.46 : 0.62)
      if (i === 0 || i === 4) {
        const fifth = i === 4 && chords[0] === chords[1] && !chorus
        add('bass', i === 0 ? 0.98 : 0.8, chord[0] + (fifth ? 7 : 0), ending ? 7 : 2.8)
      } else if (chorus && i === 7) add('bass', 0.55, chord[0] + 7, 0.85)
      if (i % 4 === 0 || (arrangement === 'solo' && i % 4 === 2)) {
        const strength = arrangement === 'vocal' ? 0.38 : i % 4 === 0 ? 0.72 : 0.52
        for (let j = 1; j <= 3; j++)
          add(
            'chord',
            strength,
            chord[j]!,
            ending ? 7 : arrangement === 'vocal' ? 3.6 : 1.65,
            (j - 1) * 0.009,
          )
      }
      return hits
    }),
  )
}

export type BandTrack = ReturnType<typeof arrangeBand>
