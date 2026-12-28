import { useEffect, useRef, useState } from 'react'
import { rate, type TakeAPI, type Work } from '../../host/takes/model'
import { studio } from '../audio'
import { playTracks } from '../playTracks'

export function useReplay(api: TakeAPI, work: Work | undefined, volume: number) {
  const player = useRef<ReturnType<typeof playTracks> | null>(null)
  const [playing, play] = useState(false)
  const [position, seek] = useState(0)
  const [levels, setLevels] = useState([100, 100, 100])
  const [solo, select] = useState(-1)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  function mix() {
    return levels.map((v, i) => (solo < 0 || i === solo ? v / 100 : 0))
  }
  function pause() {
    seq.current++
    seek(player.current?.pause() ?? 0)
    play(false)
  }
  useEffect(() => {
    const off = studio()?.onInterrupt(pause)
    const clear = () => {
      seq.current++
      player.current?.close()
      player.current = null
    }
    seek(0)
    setLevels([100, 100, 100])
    select(-1)
    setError(false)
    play(false)
    return () => {
      clear()
      off?.()
    }
  }, [work?.id])
  useEffect(() => {
    player.current?.mix(mix())
  }, [levels, solo])
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => seek(player.current?.position() ?? 0), 80)
    return () => clearInterval(timer)
  }, [playing])
  function fail() {
    pause()
    setError(true)
  }
  async function resume(at = position) {
    if (!work || !volume || !work.frames) return
    const key = ++seq.current
    setError(false)
    try {
      const audio = (player.current ??= playTracks(
        work.frames,
        work.voiceRate ? 3 : 2,
        volume,
        async (index) => {
          const result = await api.read(work.id, index)
          if (!result) return null
          return result.voice
            ? [result.lead, result.band, result.voice]
            : [result.lead, result.band]
        },
        () => {
          play(false)
          seek(0)
        },
        fail,
        true,
      ))
      audio.seek(at)
      play(true)
      await audio.play(mix())
    } catch {
      if (seq.current === key) fail()
    }
  }
  return {
    playing,
    position,
    levels,
    setLevels,
    solo,
    select,
    error,
    pause,
    duration: (work?.frames ?? 0) / rate,
    toggle: () => (playing ? pause() : void resume()),
    move: (to: number) => {
      if (playing) void resume(to)
      else player.current?.seek(to)
      seek(to)
    },
  }
}
