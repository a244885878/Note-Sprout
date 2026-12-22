import { useCallback, useRef, useState } from 'react'
import { notes } from './demo'
import { createPlayback, type Speed } from './playback'
import { idle, interrupt, playNote, type Mode, type Session } from './session'
import type { createSynth } from './sound'

export function useSession() {
  const [session, setSession] = useState<Session>(idle)
  const [speed, setSpeed] = useState<Speed>(1)
  const playback = useRef<ReturnType<typeof createPlayback> | null>(null)

  const stop = useCallback((keepPlace = false) => {
    if (keepPlace && playback.current) {
      playback.current.pause()
      return
    }
    playback.current?.stop()
    playback.current = null
    setSession(keepPlace ? interrupt : idle)
  }, [])

  const press = useCallback((source: string, midi?: number) => {
    setSession((previous) => playNote(previous, source, midi))
  }, [])

  function browse(index?: number) {
    if (index !== undefined && !notes[index]) return
    setSession((previous) => {
      if (previous.mode !== 'idle' && previous.mode !== 'complete') return previous
      return index === undefined ? idle : { mode: 'idle', index }
    })
  }

  function start(mode: Mode, audio: ReturnType<typeof createSynth>) {
    const from = session.mode === 'idle' ? (session.index ?? 0) : 0
    stop()
    if (mode === 'practice') {
      setSession({ mode, index: from })
      return
    }
    playback.current = createPlayback(mode, from, speed, audio, (next) => {
      if (next.mode === 'complete') playback.current = null
      setSession(next)
    })
  }

  function changeSpeed(next: Speed) {
    playback.current?.setSpeed(next)
    setSpeed(next)
  }

  function pause() {
    playback.current?.pause()
  }
  function resume() {
    playback.current?.resume()
  }
  return { session, start, press, stop, browse, speed, changeSpeed, pause, resume }
}
