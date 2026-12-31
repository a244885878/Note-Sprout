import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { keyboardMap } from '@notesprout/music-theory'
import { initialSong, type Song } from '../../library/catalog/catalog'
import type { Arrangement } from '../../library/score/arrangement'
import { arrangeBand } from '../../band/playback/parts'
import { useBacking } from '../../band/playback/useBacking'
import { useCollection } from '../../collection/store/context'
import { useSession } from './useSession'
import { createNative, studio, type NativeEngine } from '../../../electron/renderer/playback/audio'
import { singingBand } from '../../../electron/renderer/singing/playback/live'
import type { Mode } from './session'
import { guideNotes } from '../demo/fingering'
import { useInstrument } from './useInstrument'
import {
  desktopKey,
  type useInstrument as useDesktopInstrument,
} from '../../../electron/renderer/keys/layout'
import { performanceVolume } from '../sound/volume'
import { vocalExpression } from '../../library/score/expression'
import { toneLabels, createSynth, type Tone } from '../sound/sound'

type Voice = { midi: number; release: () => void }
const keyCodes = new Set(keyboardMap().map((key) => key.code))

export function usePiano() {
  const synth = useRef<ReturnType<typeof createSynth> | NativeEngine | null>(null)
  const playing = useRef(new Map<string, Voice>())
  const ringing = useRef(new Map<number, () => void>())
  const [song, setSong] = useState(() => initialSong(globalThis.location?.search ?? ''))
  const { entries } = useCollection()
  // 其他标签页更名时，只同步当前记录的展示信息。播放继续用启播时的谱和伴奏。
  const displayed = useMemo(
    () => (song.localId && entries.find((row) => row.id === song.localId)?.song) || song,
    [entries, song],
  )
  const [arrangement, setArrangement] = useState<Arrangement>('solo')
  const [volume, setVolume] = useState(65)
  const bandEnabled = !!song.vocal && arrangement === 'solo'
  const output = performanceVolume(volume, !!song.backing && bandEnabled)
  const backing = useBacking(song, output)
  const melody = backing.restored?.solo ?? song.solo
  const raw = arrangement === 'solo' ? melody : (backing.restored?.vocal ?? song.vocal ?? melody)
  const preferenceId = song.localId && song.localId + '.' + arrangement
  const instrument = useInstrument(raw, preferenceId, arrangement === 'vocal', song.preset)
  const {
    score,
    recommendation,
    register,
    bounds,
    tone,
    octave: freeOctave,
    shift: shiftKeys,
  } = instrument
  useLayoutEffect(() => {
    synth.current?.changeTone(tone)
  }, [tone])
  const restart = useRef<{ mode: Mode; paused: boolean } | undefined>(undefined)
  const unavailable =
    backing.waitingForSamples ||
    (song.backing && !backing.audio && (bandEnabled || (song.legacyVoice && !backing.error)))
  const track = useMemo(
    () =>
      bandEnabled && !song.backing && song.harmony
        ? arrangeBand(song.harmony, arrangement)
        : undefined,
    [song, arrangement, bandEnabled],
  )
  const { session, start, press, stop, browse, speed, changeSpeed, pause, resume, clock } =
    useSession(
      score,
      import.meta.env.MODE === 'desktop' && arrangement === 'vocal'
        ? (play) => singingBand(raw, play)
        : track,
      bandEnabled && backing.audio
        ? { audio: backing.audio, samples: backing.samples, melody: raw.demo }
        : undefined,
    )
  const [keys, setKeys] = useState<number[]>([])
  const [error, setError] = useState(false)
  const [autoDynamics, setAutoDynamics] = useState(true)
  // 曲谱使用预排的动态指法，退出后恢复自由弹奏的设置。
  const locked = session.mode !== 'idle' && session.mode !== 'complete'
  const pitchLocked = locked && session.mode !== 'demo'
  const withRecording = locked && bandEnabled && !!backing.audio
  useLayoutEffect(() => {
    const player = synth.current
    if (!player) return
    const piano = tone === 'piano' && !score.instrumental
    const shared = !!backing.samples && speed === 1 && !score.transposition
    player.setRecording(withRecording, piano ? output / 100 : undefined, shared)
  }, [withRecording, tone, score.instrumental, score.transposition, speed, output, backing.samples])
  const preview = session.mode === 'idle' ? session.index : undefined
  const selected = locked ? session.index : preview
  const guide =
    selected !== undefined && session.mode !== 'complete'
      ? guideNotes(score, session, selected)
      : undefined
  const octave = guide?.note.octave ?? freeOctave
  const ordinary = useMemo(() => keyboardMap(octave), [octave])
  const mapping =
    import.meta.env.MODE === 'desktop'
      ? (instrument as ReturnType<typeof useDesktopInstrument>).mapped(octave, locked, !!guide)
      : ordinary
  const shift = useCallback(
    (direction: number) => {
      if (pitchLocked) return
      shiftKeys(direction)
    },
    [pitchLocked, shiftKeys],
  )

  const releaseKeys = useCallback(() => {
    playing.current.forEach((voice) => voice.release())
    playing.current.clear()
    ringing.current.forEach((stop) => stop())
    ringing.current.clear()
    synth.current?.releasePedal()
    setKeys([])
  }, [])

  const stopAll = useCallback(
    (keepPlace = false) => {
      stop(keepPlace)
      if (import.meta.env.MODE === 'desktop') studio()?.send({ type: 'silence' })
      releaseKeys()
    },
    [stop, releaseKeys],
  )

  function choose(next: Song, version: Arrangement = 'solo') {
    if (next === song && version === arrangement) return
    restart.current =
      next === song && session.mode !== 'idle' && session.mode !== 'complete'
        ? { mode: session.mode, paused: session.mode !== 'practice' && !!session.paused }
        : undefined
    stopAll()
    clock.publish(0)
    instrument.select(next.localId && next.localId + '.' + version)
    setSong(next)
    setArrangement(version)
  }

  // 切换声部后从第一小节重开，使用新声部的音色，保留速度和暂停状态。
  useLayoutEffect(() => {
    const pending = restart.current
    if (!pending || unavailable || !synth.current) return
    restart.current = undefined
    start(pending.mode, synth.current, pending.paused)
  }, [start, unavailable])

  function changeBand(value: boolean) {
    if (song.vocal) choose(song, value ? 'solo' : 'vocal')
  }

  useLayoutEffect(() => {
    const audio = synth.current
    if (audio) audio.volume.setTargetAtTime(output / 100, audio.context.currentTime, 0.01)
  }, [output])

  const enable = useCallback(() => {
    try {
      if (!synth.current) {
        const api = import.meta.env.MODE === 'desktop' && studio()
        const audio = api && api.native ? createNative(api, tone) : createSynth(tone)
        audio.volume.value = output / 100
        synth.current = audio
      }
      const { context } = synth.current
      if (context.state !== 'running') {
        void context.resume().catch(() => {
          if (synth.current?.context === context) {
            stopAll()
            setError(true)
          }
        })
      }
      setError(false)
      return synth.current
    } catch {
      setError(true)
      return null
    }
  }, [stopAll, tone, output])

  // 整段跟练和演奏使用同一钢琴余量，抢拍、错键或关闭自动力度都不会突然变响。
  const lead = useMemo(
    () =>
      !!score.precise &&
      (score.instrumental || !!score.demo?.some((n) => vocalExpression(n.expression))),
    [score],
  )
  const playingLead = lead && (session.mode === 'practice' || session.mode === 'perform')
  const input = useCallback(
    (source: string, midi?: number, physical = false) => {
      const previous = playing.current.get(source)
      if (!physical && previous?.midi === midi) return
      if (previous) {
        previous.release()
        press(source)
      }
      playing.current.delete(source)
      if (midi !== undefined || physical) {
        const audio = enable()
        if (audio) {
          // 画面可能还在上一个音区。只在按中谱上提示的电脑键时采用该谱音，
          // 其它按键沿用画面上的映射，触屏始终按所点的琴键发声。
          const target = press(source, midi, physical)
          midi = target?.midi ?? midi
          if (midi === undefined) return
          ringing.current.get(midi)?.()
          ringing.current.delete(midi)
          const release = audio.playKey(
            midi,
            autoDynamics ? target?.velocity : undefined,
            autoDynamics ? target?.expression : undefined,
            speed,
            playingLead,
            autoDynamics
              ? target?.guide
              : target?.expression?.backingDb !== undefined
                ? { fixedGrand: true }
                : undefined,
          )
          playing.current.set(source, { midi, release })
          // 松开主音时允许同拨的低音、琶音按谱自然收尾。重拨、暂停或切歌时收弦。
          if (target?.strings?.length) {
            const now = audio.context.currentTime
            for (const n of target.strings) {
              ringing.current.get(n.midi)?.()
              const start = now + Math.max(0, n.start - target.at) / speed
              ringing.current.set(n.midi, audio.play(n.midi, start, n.seconds / speed, n.velocity))
            }
          }
        }
      }
      setKeys(Array.from(playing.current.values(), (voice) => voice.midi))
    },
    [autoDynamics, enable, press, speed, playingLead],
  )

  function toggle(mode: Mode) {
    if (unavailable) return
    if (session.mode === mode) return stopAll()
    const audio = enable()
    if (!audio) return
    releaseKeys()
    start(mode, audio)
  }

  function restartMode(mode: Mode) {
    if (unavailable) return
    const audio = enable()
    if (!audio) return
    stopAll()
    start(mode, audio)
  }

  function togglePause() {
    if (session.mode !== 'demo' && session.mode !== 'perform') return
    if (session.paused && !enable()) return
    releaseKeys()
    if (session.paused) resume()
    else {
      pause()
      // 主音已结束时，共鸣仍可能单独发声。
      if (import.meta.env.MODE === 'desktop') studio()?.send({ type: 'silence' })
    }
  }

  function changeTone(next: Tone) {
    instrument.setTone(next)
  }

  function changeRegister(next: number) {
    if (pitchLocked || !bounds.includes(next)) return
    instrument.setRegister(next)
  }

  function applyRecommendation() {
    if (pitchLocked || !recommendation) return
    instrument.applyRecommendation()
  }

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        document.querySelector('.ant-modal-wrap:not([style*="display: none"])') ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest(
            'input:not([type=radio]):not([type=range]), textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]',
          ))
      )
        return
      if (
        import.meta.env.MODE === 'desktop' &&
        event.code === 'Space' &&
        studio()?.native &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest('button, [role="switch"], [role="slider"]')
        )
      ) {
        event.preventDefault()
        studio()?.send({ type: 'pedal', down: true, depth: event.shiftKey ? 1 : undefined })
        return
      }
      if (import.meta.env.MODE === 'desktop')
        return desktopKey(event, mapping, session.mode === 'perform', shift, input)
      const direction = { Digit1: -1, Digit4: 0, Digit8: 1 }[event.code]
      if (direction !== undefined) {
        event.preventDefault()
        shift(direction)
        return
      }
      const midi = mapping.find((key) => key.code === event.code)?.midi
      const physical = session.mode === 'perform' && keyCodes.has(event.code)
      if (midi !== undefined || physical) {
        event.preventDefault()
        input(event.code, midi, physical)
      }
    }
    const up = (event: KeyboardEvent) => {
      // 简易指法的黑键绑定按下时的物理键，松开 Shift 不会提前收音。
      if (import.meta.env.MODE === 'desktop') input('Shift+' + event.code)
      if (import.meta.env.MODE === 'desktop' && event.code === 'Space')
        studio()?.send({ type: 'pedal', down: false })
      return input(event.code)
    }
    const leave = () => stopAll(true)
    const visibility = () => {
      if (document.hidden) leave()
    }
    const unsubscribe =
      import.meta.env.MODE === 'desktop'
        ? studio()?.onInterrupt((failed) => {
            leave()
            if (failed) setError(true)
          })
        : undefined
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      if (import.meta.env.MODE === 'desktop') unsubscribe?.()
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [input, mapping, session.mode, shift, stopAll])

  useEffect(
    () => () => {
      stopAll()
      void synth.current?.context.close()
      synth.current = null
    },
    [stopAll],
  )

  const target = guide?.note.rest ? undefined : guide?.note.key
  const upcoming = guide?.next
  return {
    upcoming,
    active: session.mode === 'demo' && !session.paused && target ? [...keys, target.midi] : keys,
    target,
    mapping,
    shift,
    octave,
    locked,
    pitchLocked,
    pitchError: backing.pitchError && !!score.transposition && bandEnabled,
    session,
    browse,
    controls: {
      tuning: instrument.tuning,
      unavailable: !!unavailable,
      preparing: !!unavailable && backing.preparing,
      reviewFallback: backing.reviewFallback && bandEnabled,
      oldScore:
        !!song.legacyInstrumental ||
        (!!song.legacyVoice && !!(backing.audio || backing.error) && !backing.restored),
      backingError: !!unavailable && !!backing.error,
      suggestion: recommendation
        ? toneLabels[recommendation.tone] + ' · 常用音域 ' + recommendation.melody
        : undefined,
      restart: restartMode,
      speed,
      changeSpeed,
      togglePause,
      toggle,
      openLibrary: () => stopAll(true),
    },
    selection: {
      song: displayed,
      arrangement,
      score,
      ...(backing.restored ? { restored: backing.restored } : {}),
      choose,
      bandEnabled,
      changeBand,
      clock,
    },
    input,
    volume,
    updateVolume: setVolume,
    autoDynamics,
    setAutoDynamics,
    tone,
    changeTone,
    recommendation,
    automaticRange: instrument.automaticRange,
    applyRecommendation,
    register,
    bounds,
    changeRegister,
    error,
  }
}
