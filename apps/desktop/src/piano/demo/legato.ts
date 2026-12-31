import { instrument, toneCutoff } from '../tones/instrument'
import { frequency } from '@notesprout/music-theory'
import type { DemoEvent } from '../../library/score/phrasing'
import { vocalExpression } from '../../library/score/expression'
import { timbres, type Tone } from '../tones/timbres'

export type DemoTrack = readonly DemoEvent[]
export type Release = (() => void) & {
  retime?: (now: number, offset: number, speed: number) => void
}

function valueAt(samples: number[], frame: number) {
  const i = Math.min(samples.length - 1, Math.floor(frame))
  const value = samples[i]!
  return value + ((samples[i + 1] ?? value) - value) * (frame - i)
}

// 每个乐句共用一根持续振荡的弦或气柱，换音时保留相位。真休止和大跳重新起音。
export function createLegato(context: BaseAudioContext, output: AudioNode) {
  function open(track: DemoTrack, tone: Tone, start: number, index: number, joined: boolean) {
    const note = track[index]!
    const {
      source,
      start: begin,
      hz,
      unit,
      key,
      body: color,
    } = instrument(context, tone, note.midi, note.velocity)
    const volume = context.createGain()
    const gate = context.createGain()
    color.connect(volume).connect(gate).connect(output)
    // 跨采样分区的连音只换音身，避免把弓头或吐音重新奏一遍。
    // 短音沿用人声包络，略过萨克斯录音开头尚未稳定的簧片噪声。
    const short = tone === 'saxophone' && vocalExpression(note.expression) && note.seconds < 0.28
    const skip = joined ? Math.min(0.13, source.loopStart * 0.7) : short ? 0.055 : 0
    begin(start, skip)
    return {
      key,
      source,
      hz,
      unit,
      color,
      level: volume.gain,
      gate: gate.gain,
      start,
      track,
      tone,
      index: -1,
      end: start,
      cut: Infinity,
      lastPitch: 0,
      lastLevel: 0,
    }
  }
  let active: ReturnType<typeof open> | undefined

  return function play(
    tone: Tone,
    track: DemoTrack,
    index: number,
    start: number,
    offset: number,
    speed: number,
  ): Release {
    const note = track[index]!
    const curve = note.expression
    const expressive = vocalExpression(curve)
    // 示范与媒体伴奏共用录音时间。抵消输出压缩器的 6 ms 预读，以及循环采样
    // playbackRate 每个渲染块更新一次的平均等待时间。手弹和琴谱时钟不提前。
    // 响度帧对应 10 ms 窗口中心，扣除约 2 ms 的采样起音。
    const ahead = expressive ? 0.006 + 64 / context.sampleRate - 0.003 : 0
    start = Math.max(context.currentTime, start - ahead)
    const pitch = frequency(note.midi)
    const { attack, gain } = timbres[tone]
    const peak = gain * (note.velocity / 80) ** 1.25
    const interval = Math.abs(note.midi - (track[index - 1]?.midi ?? note.midi))
    const rest = active ? (start - active.end) * speed : Infinity
    const adjacent =
      active &&
      active.track === track &&
      active.index === index - 1 &&
      active.tone === tone &&
      interval <= 7 &&
      offset === 0 &&
      active.end + 0.065 > context.currentTime &&
      rest >= -1e-6 &&
      rest <= 0.09 + 1e-6
        ? active
        : undefined
    // 限制同一段录音的移调范围，避免一个乐句越走越远后音色失真。
    const previous = adjacent && Math.abs(note.midi - adjacent.key) <= 4 ? adjacent : undefined
    const phrase = previous ?? open(track, tone, start, index, !!adjacent || offset > 0)
    const { source, level, color, gate } = phrase
    const { hz, unit } = phrase
    function target(seconds: number) {
      const frame = curve ? seconds / curve.step : 0
      const cents = curve ? valueAt(curve.cents, frame) : 0
      const raw = curve ? valueAt(curve.levels, frame) : 1
      const shape = expressive ? raw ** 0.8 : raw
      const color = curve?.brightness ? valueAt(curve.brightness, frame) / 100 : 0.5
      return { pitch: pitch * 2 ** (cents / 1200), level: peak * shape, color }
    }

    function schedule(at: number, from: number, rate: number, retime = false) {
      const remaining = (note.seconds - from) / rate
      const end = at + remaining
      const initial = target(from)
      if (retime) {
        // 变速时取消后续音的调制与淡出，从原声时间轴上的同一帧接续。
        gate.cancelScheduledValues(at)
        gate.setValueAtTime(1, at)
        phrase.cut = Infinity
        hz.cancelScheduledValues(at)
        level.cancelScheduledValues(at)
        color.frequency.cancelScheduledValues(at)
        hz.setValueAtTime(initial.pitch / unit, at)
        level.setValueAtTime(initial.level, at)
      } else if (previous) {
        // 仅撤销上一音的尾音，保留边界处的音高与力度，避免重复触发起音。
        level.cancelScheduledValues(phrase.end + 1e-6)
        // 短辅音按原速时长换气，慢速不延长滑音，也不会把同一乐句切成两段。
        if (rest > 1e-6) {
          hz.setValueAtTime(phrase.lastPitch / unit, at)
          level.linearRampToValueAtTime(
            phrase.lastLevel * (expressive ? Math.max(0.08, 1 - rest / 0.055) : 1 - rest / 0.11),
            at,
          )
        }
      } else {
        hz.setValueAtTime(initial.pitch / unit, at)
        level.setValueAtTime(0, at)
      }
      if (!previous || retime) color.frequency.setValueAtTime(Math.max(1400, initial.pitch * 3), at)
      // 分轨曲线已有原唱的起音和滑音，长包络会吃掉字头，换音也只需平滑一帧。
      const rise = expressive
        ? previous || from
          ? 0.009
          : Math.min(0.018, attack)
        : previous
          ? interval > 4
            ? 0.012
            : 0.024
          : from
            ? 0.009
            : attack
      const join = at + Math.min(rise, remaining * 0.32)
      const next = track[index + 1]
      const repeat =
        next && next.midi === note.midi && next.start - note.start - note.seconds < 0.045
      function ramp(time: number, weight = 1) {
        const point = target(Math.min(note.seconds, from + (time - at) * rate))
        const strength = Math.min(1, point.level / gain)
        color.frequency.linearRampToValueAtTime(
          Math.min(
            context.sampleRate * 0.46,
            toneCutoff(tone, expressive, point.pitch, strength, point.color),
          ),
          time,
        )
        hz.linearRampToValueAtTime(point.pitch / unit, time)
        level.linearRampToValueAtTime(point.level * weight, time)
      }
      // 按原声帧的时间排入曲线。断点续播可从两帧之间开始，后面的音高峰谷不跟着平移。
      const step = curve?.step ?? note.seconds
      let frame = Math.floor(from / step) + 1
      if (!previous && !retime) {
        for (; frame * step < from + (join - at) * rate; frame++) {
          const time = at + (frame * step - from) / rate
          ramp(time, (time - at) / (join - at))
        }
      }
      ramp(join)
      for (; frame * step < note.seconds; frame++) {
        const time = at + (frame * step - from) / rate
        if (time > join + 1e-6) ramp(time)
      }
      const last = target(note.seconds)
      phrase.lastPitch = last.pitch
      phrase.lastLevel = last.level * (repeat ? 0.64 : expressive ? 1 : 0.94)
      hz.linearRampToValueAtTime(phrase.lastPitch / unit, end)
      level.linearRampToValueAtTime(phrase.lastLevel, end)
      // 下一音需要切换采样时，长尾会和新基音同时发声。句尾仍保留自然释放。
      const gap = next ? (next.start - note.start - note.seconds) / rate : Infinity
      const tail = expressive ? Math.min(0.065, Math.max(0, gap) + 0.012) : 0.065
      level.linearRampToValueAtTime(0, end + tail)
      source.stop(end + 0.065)
      phrase.index = index
      phrase.end = end
      active = phrase
    }
    schedule(start, offset, speed)
    function release() {
      if (active === phrase) active = undefined
      const now = context.currentTime
      const cut = Math.max(now, start)
      if (cut >= phrase.cut || now >= phrase.end + 0.065) return
      phrase.cut = cut
      gate.setTargetAtTime(0, cut, 0.008)
      source.stop(now < phrase.start ? now : cut + 0.045)
    }
    release.retime = (at: number, from: number, rate: number) =>
      schedule(at, Math.min(note.seconds - 0.00001, from + ahead * rate), rate, true)
    return release
  }
}
