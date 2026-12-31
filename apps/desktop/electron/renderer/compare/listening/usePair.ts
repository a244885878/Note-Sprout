import { useEffect, useRef, useState } from 'react'
import { studio } from '../../playback/audio'
import { createAudition } from '../playback/player'
import type { WholeClip } from '../playback/whole'
import { streamPlayer } from '../playback/streamPlayer'
import { listeningShare, hasPiano } from './results'

type Pair = (Parameters<typeof createAudition>[0] & { duration: number }) | WholeClip
type Player = ReturnType<typeof createAudition> | ReturnType<typeof streamPlayer>

// 每次换片段时由父组件替换整个试听面板。各声部共用一次随机顺序与同一时钟。
export function usePair(clip: Pair, volume: number, open: boolean) {
  const [reversed, setReversed] = useState(() => Math.random() < 0.5)
  const [choice, setChoice] = useState(0)
  const [ensemble, setEnsemble] = useState(false)
  const [progress] = useState(() =>
    'whole' in clip
      ? [
          listeningShare(clip.reference, clip.candidate),
          listeningShare(clip.candidate, clip.reference),
        ]
      : undefined,
  )
  const tracker = progress?.[Number(reversed)]
  const [heard, setHeard] = useState(0)
  const pair = (heard >> (ensemble ? 2 : 0)) & 3
  const [vote, setVote] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [error, setError] = useState(false)
  const control = useRef<Player | undefined>(undefined)
  const [starting, setStarting] = useState(false)
  const pending = useRef(0)
  const seekFrom = useRef(0)
  function pause() {
    pending.current++
    setStarting(false)
    setPlaying(false)
    setCursor(control.current?.pause() ?? seekFrom.current)
  }
  useEffect(() => {
    if (!open) return
    const unsubscribe = studio()?.onInterrupt(pause)
    window.addEventListener('blur', pause)
    return () => {
      unsubscribe?.()
      window.removeEventListener('blur', pause)
      pending.current++
      control.current?.close()
      control.current = undefined
    }
  }, [open])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const track = choice === Number(reversed) ? clip.reference : clip.candidate
    // 排除切换时的交叉淡入和空白。独奏与合奏分开计数。
    let from = (control.current?.position() ?? 0) + 0.02
    let marked = false
    let counted = from
    const tick = () => {
      const now = Math.min(clip.duration, control.current?.position() ?? 0)
      setCursor(now)
      if (now + 0.03 < counted) counted = now + 0.02
      if (tracker && now - counted >= 0.04) {
        tracker.add(choice + (ensemble ? 2 : 0), counted, now)
        counted = Math.floor(now * 100) / 100
      }
      if (now + 0.03 < from) from = now + 0.02
      if (!marked && now - from >= 0.05) {
        if (hasPiano(track, from, now)) {
          marked = true
          setHeard((previous) => previous | (1 << (choice + (ensemble ? 2 : 0))))
        }
        from = now
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, clip, choice, ensemble, reversed, tracker])
  async function play() {
    const token = ++pending.current
    setStarting(true)
    setError(false)
    function done() {
      setPlaying(false)
      setCursor(0)
      seekFrom.current = 0
    }
    function fail() {
      pause()
      setError(true)
    }
    try {
      if (!control.current) {
        if ('whole' in clip) {
          const player = streamPlayer(clip, reversed, volume, done, fail)
          player.seek(seekFrom.current)
          control.current = player
        } else control.current = createAudition(clip, reversed, volume, done)
      }
      const player = control.current
      await player.play(choice, ensemble)
      if (token === pending.current && player === control.current) setPlaying(true)
    } catch {
      if (token === pending.current) fail()
    } finally {
      if (token === pending.current) setStarting(false)
    }
  }
  function seek(at: number) {
    pause()
    if (control.current && 'seek' in control.current) control.current.seek(at)
    seekFrom.current = at
    setCursor(at)
  }
  function again() {
    pause()
    control.current?.close()
    control.current = undefined
    seekFrom.current = 0
    setChoice(0)
    setReversed(Math.random() < 0.5)
    progress?.forEach((t) => t.reset())
    setHeard(0)
    setVote(undefined)
    setCursor(0)
  }

  function choose(value: number) {
    setChoice(value)
    control.current?.mix(value, ensemble)
  }
  function includeBand(value: boolean) {
    setEnsemble(value)
    control.current?.mix(choice, value)
  }
  function rewind() {
    seekFrom.current = 0
    control.current?.rewind()
    setCursor(0)
    void play()
  }
  return {
    reversed,
    seek,
    starting,
    heardShare: tracker?.read(ensemble),
    choice,
    choose,
    ensemble,
    includeBand,
    pair,
    vote,
    setVote,
    playing,
    cursor,
    error,
    pause,
    play,
    again,
    rewind,
  }
}
