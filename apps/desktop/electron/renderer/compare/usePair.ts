import { useEffect, useRef, useState } from 'react'
import { studio } from '../audio'
import { createAudition } from './player'
import { hasPiano } from './results'

type Pair = Parameters<typeof createAudition>[0] & { duration: number }

// 每次换片段时由父组件替换整个试听面板。各声部共用一次随机顺序与同一时钟。
export function usePair(clip: Pair, volume: number, open: boolean) {
  const [reversed, setReversed] = useState(() => Math.random() < 0.5)
  const [choice, setChoice] = useState(0)
  const [ensemble, setEnsemble] = useState(false)
  const [heard, setHeard] = useState(0)
  const pair = (heard >> (ensemble ? 2 : 0)) & 3
  const [vote, setVote] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [error, setError] = useState(false)
  const control = useRef<ReturnType<typeof createAudition> | undefined>(undefined)
  function pause() {
    setPlaying(false)
    setCursor(control.current?.pause() ?? 0)
  }
  useEffect(() => {
    if (!open) return
    const unsubscribe = studio()?.onInterrupt(pause)
    window.addEventListener('blur', pause)
    return () => {
      unsubscribe?.()
      window.removeEventListener('blur', pause)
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
    const tick = () => {
      const now = Math.min(clip.duration, control.current?.position() ?? 0)
      setCursor(now)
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
  }, [playing, clip, choice, ensemble, reversed])
  async function play() {
    setError(false)
    try {
      const player = (control.current ??= createAudition(clip, reversed, volume, () => {
        setPlaying(false)
        setCursor(0)
      }))
      await player.play(choice, ensemble)
      if (control.current !== player) return
      setPlaying(true)
    } catch {
      setError(true)
    }
  }
  function again() {
    pause()
    control.current?.close()
    control.current = undefined
    setChoice(0)
    setReversed(Math.random() < 0.5)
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
    control.current?.rewind()
    setCursor(0)
    void play()
  }
  return {
    reversed,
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
