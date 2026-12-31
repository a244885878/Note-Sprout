import { useEffect, useRef, useState } from 'react'
import { aligned } from '../../../host/takes/mix/alignment'
import { rate, type TakeAPI, type Work, type Alignment } from '../../../host/takes/model'
import { studio } from '../../playback/audio'
import { playTracks } from '../../playback/playTracks'

export function useReplay(api: TakeAPI, work: Work | undefined, volume: number) {
  const player = useRef<ReturnType<typeof playTracks> | null>(null)
  const [playing, play] = useState(false)
  const [position, seek] = useState(0)
  const saved = work?.mix?.alignment ?? aligned
  const [alignment, apply] = useState<Alignment>(saved)
  const timing = useRef(alignment)
  const [levels, setLevels] = useState(work?.mix?.levels ?? [100, 100, 100])
  const [solo, select] = useState(-1)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  function mix() {
    return levels.map((v, i) => (solo < 0 || i === solo ? v / 100 : 0))
  }
  function pause() {
    seq.current++
    const at = player.current?.pause()
    if (at !== undefined) seek(at)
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
    setLevels(work?.mix?.levels ?? [100, 100, 100])
    timing.current = saved
    apply(saved)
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
          const result = await api.read(work.id, index, timing.current)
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
    alignment,
    dirty:
      !!work?.invalidMix ||
      levels.some((v, k) => v !== (work?.mix?.levels[k] ?? 100)) ||
      alignment.offsetMs !== saved.offsetMs ||
      alignment.driftMs !== saved.driftMs,
    adjust(next: Alignment) {
      pause()
      timing.current = next
      apply(next)
    },
    resume,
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
