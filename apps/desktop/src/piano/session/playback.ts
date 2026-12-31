import { original } from '../demo/demo'
import { maxRing, releaseTime } from '../demo/articulation'
import type { DemoEvent } from '../../library/score/phrasing'
import { vocalExpression } from '../../library/score/expression'
import { slotsPerBar, type ScoreData } from '../../library/score/score'
import type { createBand } from '../../band/playback/transport'
import { position, scoreTarget, type TimedMode } from './session'
import type { Release } from '../demo/legato'
import type { createSynth } from '../sound/sound'

export const speeds = [0.5, 0.75, 1, 1.25] as const
export type Speed = (typeof speeds)[number]

type Audio = {
  context: Pick<AudioContext, 'currentTime'>
  play: ReturnType<typeof createSynth>['play']
  playDemo?: ReturnType<typeof createSynth>['playDemo']
  prepareDemo?(track: DemoEvent[], speed: number): DemoEvent[]
}
type Voice = { start: number; end: number; release: Release }
// 示范钢琴会连住短辅音并保留制音尾声，在此期间暂停、切曲仍能关掉声源。
const demoTail = maxRing + releaseTime(1)
type Snapshot = ReturnType<typeof position>

// 用原速下经过的秒数保存进度，包含预备拍和音符内部的小数部分。
// 只有画面跨过音符、整拍或暂停状态变化时才通知 React。
export function createPlayback(
  mode: TimedMode,
  from: number,
  speed: Speed,
  audio: Audio,
  notify: (state: Snapshot) => void,
  score: ScoreData = original,
  band?: ReturnType<typeof createBand> & {
    startDelay?: (rate: number) => number
    preparing?: () => boolean
  },
  publishTime?: (seconds: number) => void,
  initiallyPaused = false,
) {
  const { eighth } = score
  let { notes, demo } = score
  // 只在桌面乐队示范排入第一颗音之前对齐边界。进度、续播和调速共用这份临时轨。
  if (import.meta.env.MODE === 'desktop' && mode === 'demo' && demo && audio.prepareDemo)
    demo = audio.prepareDemo(demo, speed)
  // 分轨示范的录音和 Web Audio 都独立于画面播放。渲染卡住时，
  // 给音频线程留出约三秒的短音。只预排声音，谱面、歌词仍读当前时间。
  const recorded =
    score.pianoPedal || score.instrumental || demo?.some((note) => vocalExpression(note.expression))
  const lookAhead = recorded ? 3 : demo ? 0.8 : 0.5
  const firstSlot = notes[from]!.start
  const voices = new Map<number, Voice>()
  const initial = demo ? 0 : from
  let pending = initial
  let event = 0
  // 示范开始或续播时，录音先从当前落点启动，给保调留出准备时间。
  // 合成伴奏按绝对时间预排，正式演奏保留完整预备拍。
  const startDelay = () => (mode === 'demo' ? (band?.startDelay?.(speed) ?? 0) : 0)
  band?.setPitch(score.transposition ?? 0)
  let anchor = audio.context.currentTime + Math.max(0.03, startDelay())
  let elapsed = 0
  let paused = initiallyPaused
  let stopped = false
  let buffering = false
  let frame = 0
  let previous: Extract<Snapshot, { mode: TimedMode }> | undefined

  function progress(now: number) {
    return paused || buffering ? elapsed : elapsed + Math.max(0, now - anchor) * speed
  }

  const countIn = mode === 'perform' ? slotsPerBar * eighth : 0
  const scoreTime = (played: number) => firstSlot * eighth + Math.max(0, played - countIn)

  function display(state: Extract<Snapshot, { mode: TimedMode }>) {
    if (
      !previous ||
      previous.index !== state.index ||
      previous.event !== state.event ||
      previous.gap !== state.gap ||
      previous.countIn !== state.countIn ||
      previous.paused !== state.paused
    ) {
      previous = state
      notify(state)
    }
  }

  // 按键可能在下一帧之前到达。用同一次音频时钟读数定位谱位和字头。
  // 按中当前电脑键时一并显示新音区，避免短音已经松开才亮键。
  // 容差内的邻音不提前或倒退画面，落键不调度歌词、伴奏或示范。
  function performanceTarget(input: number | string, visibleMidi?: number) {
    if (mode !== 'perform' || stopped || paused || buffering) return
    const played = progress(audio.context.currentTime)
    const state = position(mode, played, firstSlot, score)
    if (state.mode === 'complete') return
    const time = scoreTime(played)
    let target = scoreTarget(state, input, score, time, speed)
    // 两个音区有重叠，按旧画面标出的另一枚电脑键也能弹到当前音。
    // 提示键和画面都能命中时，优先当前音，避免被邻音的抢拍容差带到另一个八度。
    if (
      typeof input === 'string' &&
      visibleMidi !== undefined &&
      target?.key.midi !== visibleMidi
    ) {
      if (!target || scoreTarget(state, visibleMidi, score))
        target = scoreTarget(state, visibleMidi, score, time, speed)
    }
    if (
      typeof input === 'string' &&
      target &&
      scoreTarget(state, target.key.midi, score) === target
    )
      display(state)
    return target
  }

  function silence() {
    cancelAnimationFrame(frame)
    voices.forEach(({ release }) => release())
    voices.clear()
    band?.reset(firstSlot)
  }

  function stop() {
    stopped = true
    silence()
  }

  function schedule(now: number, index: number) {
    voices.forEach(({ end }, key) => {
      if (end <= now) voices.delete(key)
    })
    pending = Math.max(pending, demo ? event : index)
    while (pending < (demo ?? notes).length) {
      const note = demo?.[pending] ?? notes[pending]!
      const onset =
        'midi' in note ? note.start - firstSlot * eighth : (note.start - firstSlot) * eighth
      const start = anchor + (onset - elapsed) / speed
      if (start > now + lookAhead) break

      // 继续时只补当前音的余下时值，越接近尾声越轻，避免重新重敲。
      const attack = Math.max(now, anchor, start)
      const offset = attack - start
      const duration = note.seconds / speed
      const remaining = duration - offset
      if (('midi' in note || !note.rest) && remaining > 0.01) {
        const pedal = (score.pianoPedal?.[pending] ?? 0) / speed
        const length = remaining + (demo ? demoTail : Math.max(0.9, pedal + 0.24))
        const velocity = note.velocity * (remaining / duration)
        const release =
          demo && audio.playDemo
            ? audio.playDemo(
                demo,
                pending,
                attack,
                offset * speed,
                speed,
                score.instrumental,
                !!score.picking,
              )
            : audio.play(
                'midi' in note ? note.midi : note.key.midi,
                attack,
                length,
                velocity,
                remaining,
                ...(pedal ? [pedal] : []),
              )
        voices.set(pending, { start: attack, end: attack + length, release })
      }
      pending++
    }
  }

  function update() {
    if (stopped) return
    const now = audio.context.currentTime
    // 首次给录音移调需要加载处理器。等待时冻结两条时间轴，避免跳过第一拍。
    if (mode === 'demo' && band?.preparing?.()) {
      if (!buffering) {
        elapsed = progress(now)
        buffering = true
        band.cancel()
      }
    } else if (buffering) {
      buffering = false
      anchor = now + startDelay()
    }
    const played = progress(now)
    const state = position(mode, played, firstSlot, score)
    publishTime?.(scoreTime(played))
    if (state.mode === 'complete') {
      stop()
      notify(state)
      return
    }
    if (demo && mode === 'demo') {
      const at = firstSlot * eighth + played
      while (event < demo.length && demo[event]!.start + demo[event]!.seconds <= at) event++
      state.event = event
      state.gap = !demo[event] || demo[event]!.start > at
    }
    if (paused) state.paused = true
    display(state)
    if (paused) return
    if (buffering) {
      frame = requestAnimationFrame(update)
      return
    }
    if (mode === 'demo') schedule(now, state.index)
    if (band) {
      const bandTime = band.startDelay ? played : elapsed + (now - anchor) * speed
      const slot = firstSlot + bandTime / eighth - (mode === 'perform' ? slotsPerBar : 0)
      // 录音的原速首拍与主奏同一时刻启播。画面还在预滚时不能提前启动。
      band.schedule(band.startDelay ? Math.max(now, anchor) : now, slot, eighth / speed)
    }
    frame = requestAnimationFrame(update)
  }

  function pause() {
    if (paused || stopped) return
    elapsed = progress(audio.context.currentTime)
    paused = true
    silence()
    pending = initial
    update()
  }

  function resume() {
    if (!paused || stopped) return
    anchor = audio.context.currentTime + startDelay()
    paused = false
    update()
  }

  function setSpeed(next: Speed) {
    if (stopped || speed === next) return
    const now = audio.context.currentTime
    elapsed = progress(now)
    speed = next
    if (paused) return
    anchor = Math.max(anchor, now)
    band?.setSpeed(next, now)
    // 保留已经发声的音，只撤销旧速度下预排、还未响起的音。
    voices.forEach((voice, index) => {
      if (voice.start > now) {
        voice.release()
        voices.delete(index)
        pending = Math.min(pending, index)
      }
    })
    // 已响起的分轨持续音也要改用新速度，否则会与伴奏脱开。
    if (demo && mode === 'demo') {
      const at = firstSlot * eighth + elapsed
      for (const [i, voice] of voices) {
        const note = demo[i]!
        const offset = at - note.start
        if (offset >= 0 && offset < note.seconds && voice.release.retime) {
          voice.release.retime(now, offset, speed)
          voice.end = now + (note.seconds - offset) / speed + demoTail
        }
      }
    }
    cancelAnimationFrame(frame)
    update()
  }

  // 保留播放时钟、速度和选点。移调时清掉已预排的旧音，从当前音剩余的时值续播。
  function retune(next: ScoreData) {
    if (stopped || mode !== 'demo' || next === score) return
    score = next
    notes = next.notes
    demo = next.demo
    if (import.meta.env.MODE === 'desktop' && demo && audio.prepareDemo)
      demo = audio.prepareDemo(demo, speed)
    band?.setPitch(next.transposition ?? 0)
    if (paused) return
    cancelAnimationFrame(frame)
    voices.forEach(({ release }) => release())
    voices.clear()
    pending = initial
    update()
  }

  band?.reset(firstSlot)
  update()
  return {
    stop,
    pause,
    resume,
    performanceTarget,
    setSpeed,
    retune,
    switchBand(enabled: boolean) {
      band?.switchBand(enabled)
      if (!enabled) band?.reset(firstSlot)
    },
  }
}
