import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { lyricClock } from '../../lyrics/timing/timeline'
import type { ScoreData } from '../../library/score/score'
import { recordedBand } from '../../band/recording/recorded'
import { createBand, createPracticeBand, type PlayBand } from '../../band/playback/transport'
import type { BandTrack } from '../../band/playback/parts'
import { createPlayback, type Speed } from './playback'
import { idle, interrupt, playNote, scoreTarget, type Mode, type Session } from './session'
import type { createSynth } from '../sound/sound'
import type { NativeEngine } from '../../../electron/renderer/playback/audio'

type Engine = ReturnType<typeof createSynth> | NativeEngine
function isNative(audio: Engine): audio is NativeEngine {
  return import.meta.env.MODE === 'desktop' && 'nativeBand' in audio
}

export function useSession(
  score: ScoreData,
  track?: BandTrack | ((play: PlayBand) => ReturnType<typeof createBand> | undefined),
  backing?: { audio: HTMLAudioElement; samples?: DataView; melody: ScoreData['demo'] },
) {
  const { notes } = score
  const [clock] = useState(lyricClock)
  const practice = useRef<ReturnType<typeof createPracticeBand> | null>(null)
  const [session, renderSession] = useState<Session>(idle)
  const sessionRef = useRef<Session>(idle)
  const [speed, setSpeed] = useState<Speed>(1)
  const playback = useRef<ReturnType<typeof createPlayback> | null>(null)
  useLayoutEffect(() => {
    if (sessionRef.current.mode === 'demo') playback.current?.retune(score)
  }, [score])

  // 滑奏可能在同一个指针事件中先松开再按下。发声要立即读到松键后的谱位。
  const setSession = useCallback((next: Session) => {
    if (sessionRef.current === next) return
    sessionRef.current = next
    renderSession(next)
  }, [])

  const stop = useCallback(
    (keepPlace = false) => {
      if (keepPlace && playback.current) {
        playback.current.pause()
        return
      }
      practice.current?.stop()
      practice.current = null
      playback.current?.stop()
      playback.current = null
      setSession(keepPlace ? interrupt(sessionRef.current) : idle)
    },
    [setSession],
  )

  const press = useCallback(
    (source: string, midi?: number, physical = false) => {
      const before = sessionRef.current
      const next = playNote(before, source, midi, score)
      if (practice.current && next !== before && before.mode === 'practice') {
        if (next.mode === 'practice' && next.heldBy) {
          const note = notes[next.index]!
          practice.current.follow(note.start, note.duration, !!before.heldBy)
        } else if (next.mode === 'complete') practice.current.stop()
        else if (before.heldBy) practice.current.release()
      }
      setSession(next)
      const input = physical && before.mode === 'perform' ? source : midi
      if (input === undefined) return
      const target =
        next !== before && next.mode === 'practice' && next.heldBy === source
          ? notes[next.index]
          : before.mode === 'perform'
            ? playback.current?.performanceTarget(input, midi)
            : scoreTarget(before, input, score)
      if (!target) return
      const at = target.start * score.eighth
      const line = score.precise ? score.demo : undefined
      const index = line?.findIndex((n) => Math.abs(n.start - at) < 1e-6) ?? -1
      const note = line?.[index]
      const lift = score.pianoPedal?.[target.index]
      return {
        midi: target.key.midi,
        velocity: target.velocity,
        strings: score.picking?.get(target.index)?.strings,
        at,
        expression: note?.expression,
        guide: lift
          ? { seconds: target.seconds, lift }
          : note && !score.instrumental
            ? { note, next: line?.[index + 1] }
            : undefined,
      }
    },
    [setSession, score, notes],
  )

  function browse(index?: number) {
    if (index !== undefined && !notes[index]) return
    const { mode } = sessionRef.current
    if (mode !== 'idle' && mode !== 'complete') return
    setSession(index === undefined ? idle : { mode: 'idle', index })
  }

  function start(mode: Mode, audio: Engine, paused = false) {
    let from = sessionRef.current.mode === 'idle' ? (sessionRef.current.index ?? 0) : 0
    stop()
    // 触键按原唱音程判断。用户移调超出琴面时，个别琴键会折回一个八度，
    // 不能把这样的临时跳进保留到恢复原调后的乐句里。
    const { audio: recording, samples, melody } = backing ?? {}
    audio.beginTake(melody, score.instrumental ? undefined : samples)
    const band = recording
      ? isNative(audio)
        ? audio.nativeBand(
            recording,
            score.eighth,
            samples,
            mode === 'demo' && !!score.demo?.length && !score.instrumental && !score.picking,
          )
        : recordedBand(
            recording,
            score.eighth,
            audio.context,
            samples && {
              samples,
              bus: audio.recordingBus(),
              volume: audio.volume,
            },
          )
      : import.meta.env.MODE === 'desktop' && typeof track === 'function'
        ? isNative(audio)
          ? track(audio.playBand)
          : undefined
        : track && createBand(track as BandTrack, audio.playBand, true)
    if (mode === 'practice') {
      band?.setPitch(score.transposition ?? 0)
      // 翻页或选中跨小节的延音时，从同一个音的按键位置开始跟练。
      while (from > 0 && notes[from]?.tied) from--
      const index = notes.findIndex((n, i) => i >= from && !n.rest && !n.tied)
      if (index < 0) return setSession({ mode: 'complete', finished: 'practice' })
      // 弹唱时也让逐字歌词跟随手指按住的时长，松手时停在下一个目标音。
      practice.current = createPracticeBand(band, audio.context, score.eighth, speed, clock.publish)
      setSession({ mode, index })
      return
    }
    playback.current = createPlayback(
      mode,
      from,
      speed,
      audio,
      (next) => {
        if (next.mode === 'complete') playback.current = null
        setSession(next)
      },
      score,
      band,
      clock.publish,
      paused,
    )
  }

  function changeSpeed(next: Speed) {
    playback.current?.setSpeed(next)
    practice.current?.setSpeed(next)
    setSpeed(next)
  }

  function pause() {
    playback.current?.pause()
  }
  function resume() {
    playback.current?.resume()
  }
  return {
    session,
    start,
    press,
    stop,
    browse,
    speed,
    changeSpeed,
    pause,
    resume,
    clock,
  }
}
