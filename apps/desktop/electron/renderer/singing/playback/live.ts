import { sourceParts } from '../arrangement/attach'
import { recordedBand } from './recordedBand'
import type { ScoreData } from '../../../../src/library/score/score'
import type { BandTrack } from '../../../../src/band/playback/parts'
import { createBand, type PlayBand } from '../../../../src/band/playback/transport'
import { laneOf, type Levels } from '../arrangement/arrange'

type Mix = { levels: Levels; track: BandTrack }
// 只保留当前选用的谱本。关闭客户端或换用另一版谱，均不会把设置写入原谱。
let active: WeakMap<ScoreData, Mix> | undefined
export function optionsFor(score: ScoreData) {
  return active?.get(score)
}
export function clearMix(score: ScoreData) {
  active?.delete(score)
}

export function mixTrack(source: BandTrack, levels: Levels) {
  const track: BandTrack = source.map((hits) =>
    hits.flatMap((hit) => {
      const volume = levels[laneOf(hit)]
      if (!Number.isFinite(volume) || volume < 0 || volume > 100)
        throw new RangeError('声部音量无效。')
      // 原生引擎按力度的 1.3 次方映射到振幅。在这里按试听的线性音量折回力度。
      return volume === 0 ? [] : [{ ...hit, level: hit.level * (volume / 100) ** (1 / 1.3) }]
    }),
  )
  return track
}
export function setMix(score: ScoreData, source: BandTrack, levels: Levels) {
  const track = mixTrack(source, levels)
  if (track.length !== score.totalSlots || !track.some((row) => row.length))
    throw new Error('请选择有声的辅助声部。')
  active = new WeakMap([[score, { track, levels: { ...levels } }]])
}

// 每次开始才读取选项。已经在演奏的曲目持有自己的声部，不会被试听面板改写。
export function singingBand(score: ScoreData, play: PlayBand) {
  const mix = optionsFor(score)
  if (!mix) return
  return sourceParts(score)
    ? recordedBand(mix.track, score.eighth, play)
    : createBand(mix.track, play, true)
}
