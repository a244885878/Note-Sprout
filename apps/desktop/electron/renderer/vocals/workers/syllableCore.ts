import { splitVowels } from '../../../../src/importer/vocal/vowelBoundary'
import { vocalTurns } from '../../../../src/importer/vocal/vocalTurns'
import { reviewAnchors } from '../../../../src/importer/performance/phraseAnchors'
import { compatible, groups, type SyllableTask } from './syllables'

export async function analyzeSyllables({ notes, curves, pcm, bpm }: SyllableTask) {
  const signal = new AbortController().signal
  const split = splitVowels(pcm, notes, curves, bpm)
  const turns = await vocalTurns(pcm, notes, curves, bpm, signal)
  const anchors = await reviewAnchors(pcm, notes, curves, bpm, signal)
  return compatible([split, turns, anchors].map((after) => groups(notes, after)))
}
