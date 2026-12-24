import { vocalExpression, type Expression } from '../library/expression'
import { phraseRoom } from './room'
import {
  hammerEnd,
  hammerGain,
  hammerHold,
  instrument,
  leadGain,
  pedalGain,
  sustainGain,
  toneCutoff,
} from './instrument'
import { frequency } from '@notesprout/music-theory'
import { createRhythmSection } from '../band/voices'
import { createLegato, type DemoTrack, type Release } from './legato'
import { timbres, type Tone } from './timbres'

export { toneLabels, type Tone } from './timbres'

// 补偿钢琴槌音进入音身和压缩器预读的时间。只用于能提前排程的示范，
// 不改变谱面时间、手弹响应、歌词和伴奏时钟。
const hammerAhead = 0.013

// 只看元音末尾是否确实收声。用两个短窗比较，不随颤音逐帧改钢琴音量。
// 持续按键的松手仍由演奏者控制，短音和一直唱满的连音不提前衰减。
function pianoEnding(curve: Expression) {
  const { levels, step } = curve
  const size = Math.round(0.075 / step)
  if (size < 2 || levels.length * step < 0.18) return
  const energy = (end: number) => {
    let total = 0
    for (let i = end - size; i < end; i++) total += levels[i]! ** 2
    return total
  }
  const prior = energy(levels.length - size)
  const ratio = Math.sqrt(energy(levels.length) / Math.max(0.01, prior))
  if (ratio >= 0.72) return
  const end = levels.length * step
  return { from: Math.max(0.095, end - 0.135), end, gain: 1 - (0.72 - ratio) * 0.8 }
}

export function createSynth(tone: Tone) {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const output = context.createGain()
  const compressor = context.createDynamicsCompressor()
  compressor.threshold.value = -12
  compressor.knee.value = 10
  compressor.ratio.value = 8
  compressor.attack.value = 0.003
  compressor.release.value = 0.18
  // 压缩器的预读不能拦住所有多指齐奏瞬态，最后一级只软化逼近满幅的波峰。
  const limiter = context.createWaveShaper()
  limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => {
    const x = (i - 2048) / 2048
    return Math.abs(x) <= 0.75
      ? x
      : Math.sign(x) * (0.75 + 0.2 * Math.tanh((Math.abs(x) - 0.75) / 0.2))
  })
  output.connect(compressor).connect(limiter).connect(context.destination)
  const playBand = createRhythmSection(context, output)
  const master = context.createGain()
  master.gain.value = 0.6
  master.connect(output)
  const room = phraseRoom(context, master)
  let pianoRoom: AudioNode | undefined
  let leadRoom: AudioNode | undefined
  const dampers = new Map<number, { until: number; gain: AudioParam }>()
  const vocalTracks = new WeakMap<DemoTrack, boolean>()
  const legato = createLegato(context, room)

  function voice(
    midi: number,
    start: number,
    held: number,
    velocity: number,
    options: {
      manual?: boolean
      curve?: Expression
      speed?: number
      lead?: boolean
      pedal?: number
      pianoNote?: {
        seconds: number
        gap: number
        overlap: number
        offset: number
        repeat: boolean
        leap: boolean
        link: number
      }
    } = {},
  ): Release {
    const { manual = false, curve, speed = 1, pianoNote } = options
    const { source, start: begin, unit, body } = instrument(context, tone, midi, velocity)
    const { gain, attack, decay } = timbres[tone]
    const envelope = context.createGain()
    const gate = context.createGain()
    // 分轨的力度来自持续声部。钢琴的锤击峰值比持续音高，给原伴奏留出余量。
    const pianoLead = tone === 'piano' && (options.lead || vocalExpression(curve))
    const withPedal = tone === 'piano' && !pianoLead && !!options.pedal
    const phrased = pianoLead || withPedal
    // 在连唱的元音中换键宜贴键，收声后重新开口则保留清楚的槌音。
    // 只改变触键和制音，不把歌声每一帧的抖动直接乘到钢琴采样上。
    const entry = pianoLead && curve ? Math.min(1, curve.levels[0] ?? 0) : 0
    const soft = Math.min(1, Math.max(0, (86 - velocity) / 42))
    const touch = 0.55 * soft + 0.45 * entry
    const balance = pianoLead && source.buffer ? leadGain(source.buffer) : 1
    const backingDb = pianoLead ? curve?.backingDb : undefined
    // 伴奏变密时稍提琴声和高频，安静段留出人声原来的轻重。
    // 主旋律示范和跟弹读取同一个测量值，原伴奏增益保持不变。
    const presence =
      backingDb !== undefined ? Math.min(2.9, Math.max(-1.5, (backingDb + 27) * 0.68)) : 0
    // 伴奏中的轻音不能连音头和音身一起被盖住。在琴槌之后提高一点
    // 音身的下限，保留强拍的冲击和原来轻触的明暗差异。
    const bodyLift =
      backingDb !== undefined
        ? 1.7 *
          Math.max(0, Math.min(1, (76 - velocity) / 24)) *
          Math.max(0, Math.min(1, (backingDb + 31) / 5))
        : 0
    const trim = pianoLead
      ? (0.66 * balance * 10 ** ((presence + bodyLift) / 20)) / Math.max(1, (velocity / 84) ** 0.85)
      : withPedal && source.buffer
        ? pedalGain(source.buffer, midi, velocity)
        : 1
    let filtered: AudioNode = body
    if (phrased) {
      if (pianoLead) leadRoom ??= phraseRoom(context, master, 'lead')
      else pianoRoom ??= phraseRoom(context, master, 'pedal')
      const cutoff = pianoLead
        ? 1150 + 6000 * (velocity / 110) ** 2.05 * (1 - 0.34 * touch) + 90 * presence
        : 520 + 3300 * (velocity / 110) ** 2
      const floor = pianoLead ? unit * 3 : frequency(midi) * 1.25
      if (pianoLead) body.Q.value = -5.5
      body.frequency.value = Math.min(body.frequency.value, Math.max(floor, cutoff))
      // 弹唱前奏常有轻触的高音。两级缓降能保留基音，收掉尖亮的槌击泛音。
      if (withPedal) {
        const mellow = context.createBiquadFilter()
        mellow.type = 'lowpass'
        mellow.Q.value = -3
        mellow.frequency.value = Math.max(
          1.42 * frequency(midi),
          680 + 3800 * (velocity / 110) ** 2,
        )
        filtered = body.connect(mellow)
      }
    }
    const release = pianoLead ? 0.38 : timbres[tone].release
    const peak = gain * trim * (velocity / 80) ** 1.25
    // 续播时从琴弦已振动的位置淡入，跳过琴槌。循环段内只需从延音起点播放。
    const elapsed = pianoNote && pianoNote.offset > 0.001 ? pianoNote.offset / speed : 0
    const base = frequency(midi) / unit
    // 录音进入循环前已有自然衰减，避免长音被两次衰减。
    const sustainTime = phrased && source.loop ? source.loopStart / base : 0.28
    const levelAt = (at: number) =>
      peak * Math.exp((-5 * Math.max(0, at - start + elapsed - sustainTime)) / (decay ?? 60))
    let tail = 0
    source.playbackRate.value = base
    const follow = manual && !decay && curve
    const voiced = follow && vocalExpression(curve)
    const onset = pianoLead ? 0.002 + 0.004 * touch : withPedal ? 0.004 + 0.005 * soft : attack
    const rise = Math.min(elapsed ? 0.01 : onset, held * 0.3)
    envelope.gain.setValueAtTime(0, start)
    // 跟随本键的滑音和气息。超过谱面时长后回到正常持音，只有松开琴键才释放。
    if (follow) {
      const rate = source.playbackRate
      const finish = start + (curve.cents.length * curve.step) / speed
      curve.cents.forEach((cents, i) => {
        const at = start + (i * curve.step) / speed
        const value = base * 2 ** (cents / 1200)
        if (i === 0) rate.setValueAtTime(value, start)
        else rate.linearRampToValueAtTime(value, at)
        if (!voiced) return
        const level = peak * curve.levels[i]! ** 0.8
        const color = (curve.brightness?.[i] ?? 50) / 100
        const cutoff = toneCutoff(tone, true, value * unit, Math.min(1, level / gain), color)
        if (i === 0) body.frequency.setValueAtTime(cutoff, at)
        else body.frequency.linearRampToValueAtTime(cutoff, at)
        if (!i || at > start + rise)
          envelope.gain.linearRampToValueAtTime(level, Math.max(start + rise, at))
      })
      rate.linearRampToValueAtTime(base, finish + 0.06)
      if (voiced) envelope.gain.linearRampToValueAtTime(peak, finish + 0.18)
    }
    if (!voiced)
      envelope.gain.linearRampToValueAtTime(elapsed ? levelAt(start + rise) : peak, start + rise)
    function finishAt(at: number, remaining: number, rate: number) {
      // 清辅音不等于钢琴休止。短气隙内连到下一键，同音留出抬指的时间。
      const ring =
        pianoNote && pianoNote.gap < 0.32
          ? Math.min(
              0.3,
              ((pianoNote.gap + pianoNote.overlap) / rate) *
                Math.min(1, (0.32 - pianoNote.gap) / 0.14),
            )
          : 0
      const end = Math.max(
        start + rise,
        Math.min(start + (decay ?? 60) - elapsed, at + remaining + ring),
      )
      tail = end + release
      // 制音器先落一部分。下一键敲下时仍有共鸣，但旧基音必须迅速退到新音之后。
      // 同键再击要先抬指。旧音在新琴槌落下前收弱，避免同一段采样相加、
      // 抵消造成忽强忽弱。快弹时缩短抬指时间，保持每个短音的音身。
      const leap = pianoNote?.leap && pianoNote.gap < 0.18
      const link = pianoNote?.link ?? 0
      const repeat = pianoNote?.repeat && pianoNote.gap < 0.18
      const liftTime = repeat
        ? Math.min(0.022 - 0.01 * link, remaining * 0.2)
        : leap
          ? Math.min(0.021 - 0.007 * link, remaining * 0.18)
          : Math.min(0.014 - 0.01 * link, remaining * 0.18)
      const damp =
        pianoNote && pianoNote.gap < 0.32
          ? Math.max(start + rise, at, end - Math.min(ring, pianoNote.overlap / rate) - liftTime)
          : end
      if (decay) {
        const sustain = Math.min(damp, start + sustainTime - elapsed)
        if (sustain >= start + rise && sustain >= at) envelope.gain.setValueAtTime(peak, sustain)
        if (damp > sustain) envelope.gain.exponentialRampToValueAtTime(levelAt(damp), damp)
      } else envelope.gain.setValueAtTime(peak, end)
      if (pianoLead && pianoNote) {
        const level = levelAt(damp)
        // 句尾半踏板放开，气口里只留渐弱的余音。换键时根据实际交叠时间
        // 收掉上一根弦，级进快收，协和音可以托住下一键的起音。
        const breath = Math.max(0, Math.min(1, (pianoNote.gap - 0.18) / 0.15))
        const shared = Math.min(1, Math.min(ring, pianoNote.overlap / rate) / 0.19) ** 2
        const body = leap
          ? 0.105
          : repeat
            ? 0.21 + 0.025 * link
            : 0.2 + 0.05 * link + 0.42 * breath + 0.24 * shared
        envelope.gain.exponentialRampToValueAtTime(
          level * body,
          damp + (leap ? 0.042 : repeat ? 0.045 : 0.052 + shared * 0.061),
        )
        envelope.gain.exponentialRampToValueAtTime(
          level * (leap ? 0.036 : 0.085),
          end + 0.11 + breath * 0.14,
        )
      }
      envelope.gain.exponentialRampToValueAtTime(0.00001, tail)
    }
    finishAt(start, held, speed)
    if (manual && phrased) {
      // 再击同一琴键时旧弦的余振迅速退去。不能用全局门限截断同时按住的其他键。
      for (const [key, voice] of dampers) if (voice.until <= start) dampers.delete(key)
      const previous = dampers.get(midi)
      if (previous) {
        previous.gain.setTargetAtTime(0, start, 0.004)
        dampers.delete(midi)
      }
    }
    const ending = pianoLead && curve ? pianoEnding(curve) : undefined
    const damper = ending && context.createGain()
    function taper(at: number, offset: number, rate: number) {
      if (!ending || !damper) return
      const remaining = (ending.end - offset) / rate
      const span = (ending.end - ending.from) / rate
      damper.gain.cancelScheduledValues(at)
      damper.gain.setValueAtTime(
        ending.gain ** Math.max(0, Math.min(1, 1 - remaining / span)),
        at + Math.max(0, remaining - span),
      )
      if (remaining > 0) damper.gain.exponentialRampToValueAtTime(ending.gain, at + remaining)
    }
    if (damper) {
      envelope.connect(damper)
      taper(start, pianoNote?.offset ?? 0, speed)
    }
    const voiceOutput = damper ?? envelope
    voiceOutput.connect(gate).connect(pianoLead ? leadRoom! : withPedal ? pianoRoom! : room)
    const nodes: AudioScheduledSourceNode[] = [source]
    // 钢琴不弯音。原唱从邻音滑进来的字头轻触，让音身接住元音，
    // 清晰落在键上的字头则保留槌声。示范与手动按键使用同一条曲线。
    const glide =
      pianoLead && curve ? Math.min(1, Math.max(0, (Math.abs(curve.cents[0] ?? 0) - 50) / 95)) : 0
    const hammerLevel =
      phrased && !elapsed && source.buffer
        ? hammerGain(source.buffer) * 10 ** (-(bodyLift + 1.8 * glide * entry * (1 - soft)) / 20)
        : 1
    const support =
      phrased && source.loop && source.buffer ? sustainGain(source.buffer, source.loopStart) : 1
    if (tone === 'vibraphone') {
      const rotor = context.createOscillator()
      const depth = context.createGain()
      rotor.frequency.value = 5.2
      depth.gain.value = 0.14
      // 调制独立增益，不能在包络衰减后重新打开声音。
      const resonance = context.createGain()
      resonance.gain.value = 0.86
      rotor.connect(depth).connect(resonance.gain)
      body.connect(resonance).connect(envelope)
      nodes.push(rotor)
    } else if (hammerLevel < 1 || support > 1) {
      // 只减轻过响的槌头，再平滑回到原来的力度。独立于制音踏板，
      // 极短按键提前抬起、暂停或换速时不会因后续的回升重新发声。
      const hammer = context.createGain()
      const lift = 0.18 / base
      // 高音弦在前 300 毫秒已明显衰减，踏板托音要赶在这里，不能等到循环点。
      const supportAt = withPedal && unit > 550 ? Math.min(sustainTime, 0.34 / base) : sustainTime
      const portion = Math.max(0, Math.min(1, (elapsed - lift) / (supportAt - lift)))
      hammer.gain.value = elapsed ? support ** portion : hammerLevel
      if (!elapsed) {
        hammer.gain.setValueAtTime(hammerLevel, start + hammerHold / base)
        hammer.gain.linearRampToValueAtTime(1, start + hammerEnd / base)
      }
      if (support > 1 && elapsed < supportAt) {
        hammer.gain.setValueAtTime(support ** portion, start + Math.max(0, lift - elapsed))
        hammer.gain.exponentialRampToValueAtTime(support, start + supportAt - elapsed)
      }
      filtered.connect(hammer).connect(envelope)
    } else filtered.connect(envelope)
    nodes.forEach((node) => {
      if (node === source) {
        const skip = elapsed ? Math.min(source.loopStart, Math.max(0.045, elapsed * base)) : 0
        begin(start, voiced && tone === 'saxophone' ? 0.055 : skip)
      } else node.start(start)
      node.stop(tail)
    })
    const lift: Release = () => {
      const now = context.currentTime
      if (now >= tail) return
      const fade = manual ? Math.max(now, start + Math.max(attack, 0.025)) : now
      const seconds =
        manual && !voiced ? release + (withPedal ? Math.min(0.5, options.pedal!) : 0) : 0.045
      gate.gain.setTargetAtTime(0, fade, seconds / 6)
      if (manual && phrased) dampers.set(midi, { until: fade + seconds, gain: gate.gain })
      nodes.forEach((node) => node.stop(now < start ? now : Math.min(tail, fade + seconds)))
    }
    if (pianoNote) {
      // 变速只重排制音时刻，沿用同一采样和原来的自然衰减斜率。
      lift.retime = (at, offset, rate) => {
        if (at >= tail) return
        taper(at, offset, rate)
        envelope.gain.cancelScheduledValues(Math.max(start + rise, at) + 1e-6)
        finishAt(at, Math.max(0, (pianoNote.seconds - offset) / rate - hammerAhead), rate)
        source.stop(tail)
      }
    }
    return lift
  }

  // 仅重建尚未起音的预排声部，已按住的琴键和乐队保留原音色。
  const scheduled = new Set<{ start: number; replace: () => void }>()
  function prune() {
    scheduled.forEach((item) => {
      if (item.start <= context.currentTime) scheduled.delete(item)
    })
  }
  function changeTone(next: Tone) {
    if (next === tone) return
    tone = next
    prune()
    scheduled.forEach((item) => item.replace())
  }
  function schedule(start: number, create: () => Release): Release {
    prune()
    let release = create()
    const item = {
      start,
      replace() {
        release()
        release = create()
        cancel.retime = release.retime
      },
    }
    if (start > context.currentTime) scheduled.add(item)
    const cancel: Release = () => {
      scheduled.delete(item)
      release()
    }
    cancel.retime = release.retime
    return cancel
  }

  function play(
    midi: number,
    start: number,
    length: number,
    velocity: number,
    heldSeconds = length,
    pedal?: number,
  ) {
    return schedule(start, () => {
      const ringing = timbres[tone].decay && tone !== 'bass'
      const tail = tone === 'piano' && pedal ? pedal : tone === 'acoustic' ? 0.56 : 0.34
      const held = ringing ? Math.min(length, heldSeconds + tail) : heldSeconds
      return voice(midi, start, held, velocity, { pedal })
    })
  }

  function playDemo(
    track: DemoTrack,
    index: number,
    start: number,
    offset = 0,
    speed = 1,
    instrumental = false,
  ) {
    return schedule(start, () => {
      if (!timbres[tone].decay) return legato(tone, track, index, start, offset, speed)
      const note = track[index]!
      const held = (note.seconds - offset) / speed
      if (tone === 'piano' && !instrumental && !vocalTracks.has(track))
        vocalTracks.set(
          track,
          track.some((n) => vocalExpression(n.expression)),
        )
      if (tone === 'piano' && (instrumental || vocalTracks.get(track))) {
        const next = track[index + 1]
        const silence = next ? Math.max(0, next.start - note.start - note.seconds) : Infinity
        // 器乐没有清辅音。只衔接数帧内的换指，明确的短休止及时收弦。
        const gap = instrumental && silence >= 0.055 ? Infinity : silence
        // 句内保持琴弦共鸣。同键不重复叠加全音量的尾音，级进只短接，
        // 协和音程可以多留半拍，遇到下一次换键或换气提前收尾。
        const interval = next ? Math.abs(next.midi - note.midi) : 0
        // 四五度两根弦同时全响会听成更低的虚拟基音。单声部跳进
        // 在换指前先放掉旧弦的主音，只让短余响衔接，保留真实起拍。
        const leap = interval >= 5
        const resonance = leap ? 0.046 : interval >= 3 ? 0.21 : interval === 2 ? 0.078 : 0.035
        const overlap =
          !next || next.midi === note.midi ? 0 : Math.min(next.seconds * 0.76, resonance)
        // 同键、大跳和级进都跟着原唱收放。有连续的声音才贴键换指，
        // 换气和清辅音处提前收弦。音量包络比单看音程更能区分两种奏法。
        const repeat = next?.midi === note.midi
        const bridge =
          next && gap < 0.05
            ? Math.min(note.expression?.levels.at(-1) ?? 0, next.expression?.levels[0] ?? 0)
            : 0
        const link = Math.min(1, Math.max(0, (bridge - 0.16) / 0.66))
        const attack = offset > 0 ? start : Math.max(context.currentTime, start - hammerAhead)
        return voice(
          note.midi,
          attack,
          Math.max(0.01, held + start - attack - hammerAhead),
          note.velocity,
          {
            lead: true,
            curve: note.expression,
            speed,
            pianoNote: {
              seconds: note.seconds,
              gap,
              offset,
              overlap,
              leap,
              repeat,
              link,
            },
          },
        )
      }
      const strength = note.velocity * (1 - offset / note.seconds)
      return voice(note.midi, start, held + 0.07, strength)
    })
  }

  function playKey(
    midi: number,
    velocity = 80,
    curve?: Expression,
    speed = 1,
    lead = false,
    pedal?: number,
  ) {
    return voice(midi, context.currentTime, 60, velocity, {
      manual: true,
      curve,
      speed,
      lead,
      pedal,
    })
  }
  return { context, play, playDemo, playKey, playBand, changeTone, volume: output.gain }
}
