import { blockFrames, rate } from '../../../host/meter'
import { accompaniment } from '../listening/levels'
import { playTracks } from '../../playback/playTracks'
import type { WholeClip } from './whole'

// 每个源只承载两秒。三个声部在同一音频时钟安排下一块，播放中只调增益。
// 暂停、定位与失焦使进行中的读取过期，快速重选也只向主进程提交一个读取。
export function streamPlayer(
  clip: WholeClip,
  reversed: boolean,
  volume: number,
  end: () => void,
  fail: () => void,
) {
  const levels = (choice: number, band: boolean) => {
    const index = reversed ? 1 - choice : choice
    return [index === 0 ? 1 : 0, index === 1 ? clip.values.trim : 0, Number(band)]
  }
  const stream = playTracks(
    clip.whole.frames,
    3,
    Math.min(1, volume / 0.65) * clip.values.gain,
    async (index) => {
      const data = await clip.whole.read(index)
      if (!data) return null
      const values = [data.reference, data.candidate]
      if (clip.band)
        values.push(
          accompaniment(clip.band, (index * blockFrames) / rate, data.reference.length / 2),
        )
      return values
    },
    end,
    fail,
  )
  return {
    ...stream,
    play: (choice: number, band: boolean) => stream.play(levels(choice, band)),
    mix: (choice: number, band: boolean) => stream.mix(levels(choice, band)),
  }
}
