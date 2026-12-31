import type { DemoEvent } from '../../library/score/phrasing'
import { vocalExpression, type Expression } from '../../library/score/expression'
import { phraseRoom } from './room'
import {
  breathLift,
  pianoContour,
  pianoEnding,
  pianoJoin,
  pianoPresence,
  vocalTouch,
} from '../demo/vocalPiano'
import { connectOutput } from './volume'
import { activateGrand, grandLayer } from './grand'
import { colorStrike, pianoStrike, planStrikes } from './strike'
import { stringOffset, type StringStrike } from './stringOffset'
import { maxRing, releaseTime } from '../demo/articulation'
import {
  hammerEnd,
  hammerGain,
  hammerHold,
  instrument,
  leadGain,
  pedalGain,
  sustainGain,
  toneCutoff,
} from '../tones/instrument'
import { frequency } from '@notesprout/music-theory'
import { createRhythmSection } from '../../band/playback/voices'
import { createLegato, type DemoTrack, type Release } from '../demo/legato'
import { timbres, type Tone } from '../tones/timbres'

export { toneLabels, type Tone } from '../tones/timbres'

// 器乐主奏识别到的是已响起的音身，给琴槌和压缩器预读预留时间。
// 人声谱已经对齐元音上升沿，再提前会让钢琴抢在歌声前面。
const instrumentalAhead = 0.013

export function createSynth(tone: Tone) {
  return createPlayer(tone, new AudioContext({ latencyHint: 'interactive' }))
}

export function createPlayer<T extends BaseAudioContext>(tone: Tone, context: T) {
  const output = context.createGain()
  const mix = connectOutput(context, output)
  const playBand = createRhythmSection(context, output)
  const master = context.createGain()
  master.gain.value = 0.6
  master.connect(output)
  const room = phraseRoom(context, master)
  let pianoRoom: AudioNode | undefined
  let leadRoom: AudioNode | undefined
  let vocalRoom: AudioNode | undefined
  const dampers = new Map<
    number,
    { until: number; gain: AudioParam; pedal: 'chord' | 'lead' | undefined; repeatAt?: number }
  >()
  let lastPress = 0
  const vocalTracks = new WeakMap<DemoTrack, boolean>()
  const legato = createLegato(context, room)
  let useGrand: boolean | undefined

  type Strikes = ReturnType<typeof planStrikes>
  let strikes: Strikes | undefined
  // 两份数据都只读。校谱或换曲会替换其中至少一个对象，不能只按曲名复用。
  // 回到同一首曲子重播不再扫描伴奏，离开曲目后也不保留原始 PCM。
  const plans = new WeakMap<DataView, WeakMap<DemoTrack, Strikes>>()
  function prepareStrikes(track: DemoTrack, samples: DataView) {
    let scores = plans.get(samples)
    if (!scores) {
      scores = new WeakMap()
      plans.set(samples, scores)
    }
    const saved = scores.get(track)
    if (saved) return saved
    const plan = planStrikes(track, samples)
    scores.set(track, plan)
    return plan
  }
  // 示范会预排几秒的音。按谱上位置记录仍在响的弦，变速撤掉后续音
  // 也能找到真正的前一击。手弹只接本人最近一次按对的琴键。
  const scheduledStrings = new Map<number, StringStrike & { midi: number }>()
  const handStrings = new Map<number, StringStrike & { midi: number }>()
  function beginTake(track?: DemoTrack, samples?: DataView) {
    useGrand = activateGrand()
    strikes = useGrand && track && samples ? prepareStrikes(track, samples) : undefined
    scheduledStrings.clear()
    handStrings.clear()
    // 复听与播放共用本次的鼓点测量，校准时无需再扫描一次伴奏。
    const planned = strikes
    return (time: number) => planned?.get(time)?.maskDb ?? 0
  }

  function releasePedal() {
    scheduledStrings.clear()
    handStrings.clear()
    lastPress++
    const now = context.currentTime
    for (const [midi, voice] of dampers) {
      if (!voice.pedal) continue
      if (voice.until > now) voice.gain.setTargetAtTime(0, now, 0.006)
      dampers.delete(midi)
    }
  }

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
      fixedGrand?: boolean
      picking?: boolean
      pedal?: number
      written?: number
      pianoNote?: ReturnType<typeof pianoJoin> & { advance: number; offset: number }
    } = {},
  ): Release {
    const { manual = false, curve, speed = 1, pianoNote } = options
    const { gain, attack, decay } = timbres[tone]
    const envelope = context.createGain()
    const gate = context.createGain()
    // 分轨的力度来自持续声部。钢琴的锤击峰值比持续音高，给原伴奏留出余量。
    const pianoLead = tone === 'piano' && (options.lead || vocalExpression(curve))
    const pedal = tone === 'piano' && !pianoLead ? (options.pedal ?? 0) : 0
    const withPedal = pedal > 0
    const phrased = pianoLead || withPedal
    const guided = manual && !!pianoNote
    const press = manual ? ++lastPress : 0
    // 在连唱的元音中换键宜贴键，收声后重新开口则保留清楚的槌音。
    // 只改变触键和制音，不把歌声每一帧的抖动直接乘到钢琴采样上。
    const entry = pianoLead && curve ? Math.min(1, curve.levels[0] ?? 0) : 0
    const soft = Math.min(1, Math.max(0, (86 - velocity) / 42))
    const touch = 0.55 * soft + 0.45 * entry
    const { presence, bodyLift } = pianoPresence(velocity, pianoLead ? curve?.backingDb : undefined)
    const vocal = pianoLead && curve ? vocalTouch(curve, velocity, entry, presence) : undefined
    const backingDb = vocal ? curve?.backingDb : undefined
    const recorded =
      (pianoLead && options.fixedGrand) ||
      (backingDb !== undefined && (pianoNote?.recorded ?? true))
    const repeated = pianoNote?.repeatTouch ?? 0
    // 同键贴着前一字接入时换成较轻的实录。只按谱上的字头和连唱关系选层，
    // 保证从中间续播、手弹、变速和完整示范取到同一次击弦。
    const accent = curve?.pianoAccentDb ?? 0
    const strength = velocity - 11 * repeated + 1.6 * accent + 0.68 * (vocal?.hammerDb ?? 0)
    const plan = pianoNote?.recorded ? strikes?.get(pianoNote.start) : undefined
    // 另一首歌完成导入也不能让正在演奏的主奏中途换琴。
    const layer =
      recorded && (useGrand ??= activateGrand()) ? grandLayer(midi, strength) : undefined
    // 连唱由重到轻时，推迟琴槌达到峰值的时刻，落键仍在原拍点。
    // 同键再击已有单独的选层和抬指，不重复放轻。
    const contact = layer ? (pianoNote?.legatoTouch ?? 0) * (1 - 0.68 * repeated) : 0
    // 同一根弦再次受击时，用稍缓的触键接住余振，保留完整的实录槌头。
    const restrike = layer ? pianoNote?.restrike : undefined
    const depth = restrike?.touch ?? 0
    const quick = restrike?.quick ?? 0
    // 同键连唱时让琴槌和音身分别跟随原字的明暗。普通快句只轻带，
    // 轻击采样本身已暗，避免再把经过音压到乐队下面。
    const color =
      layer && vocal
        ? restrike || pianoNote?.nextStrike
          ? 1
          : 0.35 * (pianoNote?.run?.density ?? 0)
        : 0
    const bodyShade =
      color * (vocal?.bodyShade ?? 0) * (layer === 'firm' ? 1 : layer === 'normal' ? 0.69 : 0.1)
    // 伴奏中的轻拨保留一部分手弹时的拨弦声，只影响滤波，不改变键的实际力度。
    const colorVelocity =
      decay && tone !== 'piano' && curve?.backingDb !== undefined
        ? velocity + 0.46 * Math.max(0, 82 - velocity)
        : velocity
    const {
      source,
      start: begin,
      unit,
      body,
    } = instrument(context, tone, midi, colorVelocity, layer)
    const balance = pianoLead && source.buffer ? leadGain(source.buffer) : 1
    if (backingDb !== undefined) mix.balance(start, backingDb)
    // 密集连唱时放轻弱字，连续元音间少一点槌声，重新咬字时保留起音。
    const run = vocal && pianoNote?.run
    // 乐队较响时琴身已有额外增益，弱字和重音容易一同被压平。
    // 清淡段落保留原有动态，避免把本就很轻的经过音再压低一遍。
    const pressure = Math.min(1, Math.max(0, ((curve?.backingDb ?? -28) + 28) / 7))
    const ease = run ? run.density * (1 - run.weight) * pressure : 0
    const feather = run ? run.linked * run.density * (0.3 + 0.7 * pressure) : 0
    // 取消中频凸起之后，在压缩前补回整体响度。保留原主奏和伴奏推子，
    // 强击少补，避免新放开的瞬态把连续弱字压下去。
    const backing =
      recorded && backingDb !== undefined ? Math.min(1, Math.max(0, (backingDb + 39) / 8)) : 0
    const contrast = Math.min(0.9, Math.max(-0.9, (69 - velocity) * 0.045 * pressure))
    const compensation = backing * (0.98 + 0.13 * pressure + contrast + 0.45 * repeated)
    // 新录音的琴身更饱满，按乐队疏密抵消采样更换带来的电平差。
    const calibration = layer ? -2.37 + 1.34 * pressure : 0
    // 根据原有的力度与字头重音补回压缩损失。连续弱字已有快句处理，
    // 少扣一点经过音的力度，让它和前后两个重音连在一起。
    const weight = Math.max(-0.7, Math.min(0.48, 2.6 * Math.log10(velocity / 70)))
    const emphasis = layer
      ? (weight + 0.19 * accent + 0.05 * (vocal?.hammerDb ?? 0)) * Math.max(0, 1 - 1.6 * repeated) +
        0.36 * ease
      : 0
    const gainDb =
      calibration +
      emphasis +
      (pianoNote?.vowelDb ?? 0) +
      presence +
      bodyLift +
      (vocal ? vocal.gainDb + vocal.filterTrimDb : 0) +
      accent -
      3.4 * ease ** 1.6 +
      compensation
    const keyGain = (velocity / 80) ** 1.25
    const ceilingGain = Math.max(1, (velocity / 84) ** 0.85)
    // 强音的元音补偿和琴键力度相加，可能让整段音身都落入限幅区。
    // 落键前按合计增益收缓重击，整键使用同一系数，避免追着波形调音量。
    const excess = layer ? Math.max(0, gainDb + 20 * Math.log10(keyGain / ceilingGain) - 2.55) : 0
    // 快速抬指后，第二次槌击本身已经清晰，少加一次字头重音。
    const repeatDb =
      (pianoNote?.nextStrike && restrike ? restrike.contrastDb : 0) +
      0.51 * depth -
      0.55 * (restrike?.softer ?? 0) -
      0.82 * quick * Math.min(1, Math.max(0, accent + 0.35))
    const leadDb = layer
      ? gainDb +
        0.08 +
        0.265 * pressure +
        0.17 * contact +
        repeatDb +
        0.36 * bodyShade -
        0.68 * excess
      : gainDb
    // 指弹独奏没有录音伴奏。保留器乐主线的触键和制音，单独匹配独奏音量。
    const pianoGain = options.picking ? 1.14 : 0.66
    const calibrated = recorded ? (curve?.pianoBalanceDb ?? 0) : 0
    const stroke =
      plan && layer && source.buffer
        ? pianoStrike(plan, layer, source.buffer, velocity, accent, calibrated)
        : undefined
    const trim = pianoLead
      ? (pianoGain * balance * 10 ** ((leadDb + calibrated + (stroke?.trimDb ?? 0)) / 20)) /
        ceilingGain
      : withPedal && source.buffer
        ? pedalGain(source.buffer, midi, velocity)
        : 1
    let filtered: AudioNode = body
    if (phrased) {
      if (recorded) vocalRoom ??= phraseRoom(context, master, 'vocal')
      else if (pianoLead) leadRoom ??= phraseRoom(context, master, 'lead')
      else pianoRoom ??= phraseRoom(context, master, 'pedal')
      const cutoff = pianoLead
        ? (vocal?.cutoff ??
          1150 + 6000 * (velocity / 110) ** 2.05 * (1 - 0.34 * touch) + 90 * presence)
        : // 弹唱的轻触只收一次高频，保留分解和弦里相邻的落键。
          800 + 4900 * (velocity / 110) ** 2
      const floor = pianoLead ? unit * 3 : frequency(midi) * 1.25
      if (pianoLead) body.Q.value = -3.5
      // 轻触的原截止频率有时低于军鼓盖住的泛音。只有分轨钢琴需要
      // 给琴槌和琴身的补偿滤波留出频带，强触键仍受原来的限制。
      const ceiling = stroke
        ? Math.max(body.frequency.value, 2850 + 580 * stroke.overlap)
        : body.frequency.value
      const limit = (hz: number) => Math.min(ceiling, Math.max(floor, hz))
      // 三档实录已经包含击弦的明暗变化，避免再扫动截止频率。
      // 其余琴键从手弹的明亮度出发，保留一半由元音、力度或踏板带来的变化。
      const normal = limit(layer ? (stroke?.cutoff ?? 6800) : (cutoff + ceiling) / 2)
      body.frequency.value = normal
      // 字头和元音只改变这一击的明暗。中途续播从音身接入，不重放字头。
      if (!layer && vocal && (vocal.colorShift || repeated) && !pianoNote?.offset) {
        const tilt = recorded ? 0.72 * vocal.colorShift - 0.5 * repeated : vocal.colorShift
        const head = limit(normal * 2 ** tilt)
        const vowel = limit(normal * 2 ** ((recorded ? -0.14 : -0.25) * vocal.colorShift))
        body.frequency.setValueAtTime(head, start)
        body.frequency.setValueAtTime(head, start + 0.022)
        body.frequency.exponentialRampToValueAtTime(vowel, start + 0.072)
        body.frequency.exponentialRampToValueAtTime(normal, start + 0.15)
      }
      if (!layer && vocal?.shelfDb) {
        const shelf = context.createBiquadFilter()
        shelf.type = 'highshelf'
        shelf.frequency.value = 670
        shelf.gain.value = recorded ? vocal.shelfDb / 2 : vocal.shelfDb
        filtered = body.connect(shelf)
      }
      if (stroke) filtered = colorStrike(body, stroke, start, (pianoNote?.offset ?? 0) > 0.001)
    }
    const touchPlan = stroke ? plan : undefined
    const release = pianoLead ? releaseTime(touchPlan?.carry) : timbres[tone].release
    const endPedal = touchPlan?.phrase.ending ?? 0
    const peak = gain * trim * keyGain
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
    const onset = layer
      ? 0.0025 +
        (1 - 0.76 * (touchPlan?.phrase.restart ?? 0)) *
          (0.0035 * contact +
            0.0015 * depth +
            0.002 * (touchPlan?.phrase.reply ?? 0) +
            0.006 * (touchPlan?.phrase.touch ?? 0))
      : pianoLead
        ? 0.002 +
          0.004 * touch +
          (vocal?.rise ?? 0) +
          0.002 * feather +
          (recorded ? 0.002 * (entry + repeated) : 0)
        : withPedal
          ? 0.004 + 0.005 * soft
          : attack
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
      const wanted =
        pianoNote && pianoNote.gap < 0.32
          ? ((pianoNote.gap + pianoNote.overlap) / rate) *
            Math.min(1, (0.32 - pianoNote.gap) / 0.14)
          : 0
      // 短音之后再弹同一键，保留辅音处渐弱的余响。换气、跨句和
      // 手工改谱不延长。慢放时仍遵守演奏时钟的延音上限。
      const room = touchPlan?.phrase.room ?? 0
      const between =
        pianoNote?.repeat &&
        pianoNote.recordedNext &&
        pianoNote.gap > 0.13 &&
        pianoNote.gap < 0.31 &&
        pianoNote.seconds < 0.25
          ? room *
            Math.min(
              1,
              (pianoNote.gap - 0.13) / 0.05,
              (0.31 - pianoNote.gap) / 0.062,
              (0.25 - pianoNote.seconds) / 0.05,
            )
          : 0
      const bridge = between && pianoNote ? Math.max(0, pianoNote.gap / rate - wanted) * between : 0
      const resonance = Math.min(maxRing, wanted + 0.77 * bridge)
      // 手弹按过谱音结束点时，已经弹过的气隙不再补第二次。
      // 很早松手、不够接到下一键时，只让琴弦自然衰减。
      const late = guided ? at - start - pianoNote.seconds / rate : 0
      const ring = late + remaining < -1e-6 ? 0 : Math.max(0, resonance - Math.max(0, late))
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
      // 连唱同一音时让旧弦托到下一次触键，再在新槌音内迅速收掉。
      // 两端的元音都清晰时才贴键，保留换气、辅音和旧谱原有的抬指。
      const connected = repeat && vocal ? link ** 2 : 0
      const repeatLift = vocal
        ? 0.022 * (1 - connected) * (recorded ? 1 - 0.1 * link : 1)
        : 0.022 - 0.01 * link
      // 换键两侧元音都在持续时，旧弦托到琴槌起音。同键仍然要抬指，
      // 大跳仍然快速制音，防止两根弦相叠听成低八度。
      const connectedVowel =
        vocal && pianoNote?.dip !== undefined ? Math.max(0, 1 - pianoNote.dip / 2) : 0
      const liftTime = repeat
        ? Math.min(repeatLift, remaining * 0.2)
        : leap
          ? Math.min((0.021 - 0.007 * link) * pianoNote.leapLift, remaining * 0.18)
          : Math.min(0.014 - (0.01 + 0.004 * connectedVowel) * link, remaining * 0.18)
      const breathTime =
        layer && pianoNote?.recordedNext
          ? breathLift(pianoNote.gap, rate, pianoNote.seconds, room)
          : 0
      // 慢放触及余音上限时先扣除交叠部分，不能把已经截掉的时长
      // 再从前一键扣一次。手弹晚松手时也只计算剩下的余音。
      const clipped = layer && pianoNote?.recordedNext ? Math.max(0, wanted - resonance) : 0
      const overlap = Math.min(ring, Math.max(0, (pianoNote?.overlap ?? 0) / rate - clipped))
      // 同键再击提前 3–13 ms 收弦。异键连奏允许琴身短暂相接，
      // 原唱有明显气口才额外收弦，手弹已提前松手时不继续延长。
      const separation = Math.max(0, Math.min(1, ((pianoNote?.dip ?? 0) - 5) / 5))
      const distance = pianoNote?.interval ?? 0
      // 同键可以保留余振。半音和全音叠在一起时拍频更突出，尽早收弦。
      const adjacent = !!touchPlan && distance === 1
      const ratio = adjacent ? 0.12 : distance === 2 ? 0.24 : distance === 3 ? 0.56 : 1
      const resonanceCarry = leap ? 0 : (touchPlan?.carry ?? 0) * ratio * 0.77
      const leadTime =
        layer && pianoNote && pianoNote.gap < 0.21
          ? repeat
            ? 0.013 - 0.01 * link + 0.017 * separation - 0.018 * resonanceCarry
            : (adjacent ? 0.017 : 0.01) - 0.017 * link + 0.015 * separation - 0.052 * resonanceCarry
          : liftTime
      const damp =
        pianoNote && pianoNote.gap < 0.32
          ? Math.max(
              start + rise,
              at,
              Math.min(
                end,
                end - Math.min(ring, overlap + breathTime * (1 - 0.86 * between)) - leadTime,
              ),
            )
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
        const shared = Math.min(1, overlap / 0.19) ** 2
        // 连唱大跳的抬指比断开时晚，制音也要更快。否则新旧两弦
        // 在换键后一同发声，会短暂听成低一个八度的音。
        const legatoLeap = leap && vocal ? 1 - pianoNote.leapLift : 0
        // 连续元音只让旧弦多留一点余响。保留真实的换气和大跳制音。
        const carry = recorded && !leap ? Math.max(connectedVowel, link * 0.72) : 0
        const body = layer
          ? repeat
            ? 0.19 + 0.19 * resonanceCarry
            : leap
              ? 0.115
              : (adjacent ? 0.195 : 0.272) + 0.53 * resonanceCarry
          : leap
            ? 0.105 - 0.055 * legatoLeap
            : repeat
              ? vocal
                ? 0.21 - 0.11 * connected + 0.04 * carry
                : 0.21 + 0.025 * link
              : 0.2 +
                0.05 * link +
                0.09 * connectedVowel +
                0.42 * breath +
                0.24 * shared +
                0.05 * carry
        const fall = layer
          ? repeat
            ? 0.034
            : leap
              ? 0.038
              : adjacent
                ? 0.036
                : 0.052
          : leap
            ? 0.042 - 0.009 * legatoLeap
            : repeat
              ? 0.045 - 0.032 * connected
              : 0.052 + shared * 0.061
        envelope.gain.exponentialRampToValueAtTime(
          level * (body + 0.38 * endPedal),
          damp +
            fall * (1 + 0.22 * carry) +
            (repeat ? 0.053 : 0.125) * resonanceCarry +
            0.113 * endPedal,
        )
        envelope.gain.exponentialRampToValueAtTime(
          level *
            (leap
              ? 0.036 - 0.023 * legatoLeap
              : 0.085 +
                0.075 * endPedal -
                0.065 * connected +
                0.02 * carry +
                (repeat ? 0.06 : 0.22) * resonanceCarry),
          end +
            0.11 +
            0.05 * endPedal +
            breath * 0.14 +
            0.01 * carry +
            (repeat ? 0.17 : 0.25) * resonanceCarry,
        )
      }
      envelope.gain.exponentialRampToValueAtTime(0.00001, tail)
    }
    finishAt(start, held, speed)
    if (manual) {
      // 只处理已松开的弦。跟练时可能提前换键，邻音及时抬踏板，
      // 同键再击更要迅速收住旧弦，其他手指仍能按住原音。
      for (const [key, previous] of dampers) {
        if (previous.until <= start) dampers.delete(key)
        else if (key === midi && (phrased || previous.pedal)) {
          // 准时再击时，前一键已按同键曲线制音，不再叠加一次快速截断。
          // 抢拍、错键和自由弹奏仍须及时收住旧弦。
          if (!restrike || previous.repeatAt === undefined || start + 1e-6 < previous.repeatAt)
            previous.gain.setTargetAtTime(0, start, 0.004)
          dampers.delete(key)
        } else if (previous.pedal === 'lead') {
          previous.gain.setTargetAtTime(0, start, 0.027)
          dampers.delete(key)
        } else if (withPedal && previous.pedal === 'chord' && Math.abs(midi - key) <= 2) {
          const close = start + 0.045
          if (previous.until > close + release) {
            previous.gain.setTargetAtTime(0, close, 0.022)
            previous.until = close + release
          }
        }
      }
    }
    const natural = pianoLead && curve ? pianoEnding(curve, pianoNote) : undefined
    const handover =
      pianoNote && pianoNote.gap < 0.305 && touchPlan && !pianoNote.leap && pianoNote.recordedNext
        ? Math.max(touchPlan.phrase.room, touchPlan.relax, 0.6 * touchPlan.lift) *
          Math.min(1, (0.305 - pianoNote.gap) / 0.105)
        : 0
    const releaseDepth = Math.min(1, Math.max(0, ((pianoNote?.dip ?? 0) - 3) / 5))
    const soften = handover * (1 - releaseDepth) * (natural && 'early' in natural ? 0.71 : 0.1)
    // 连击中，前一字已经收声时让制音器跟上。句末的短音则留出自然余响。
    const stop = touchPlan?.phrase.stop ?? 0
    const sustain = (touchPlan?.pedal ?? 0) * (1 - 0.25 * stop)
    const silenced =
      stop && pianoNote?.repeatRelease
        ? stop * Math.min(1, Math.max(0, (pianoNote.seconds - 0.165) / 0.093))
        : 0
    const carryDepth = sustain + (1 - sustain) * soften
    const pedalDepth = (carryDepth + (1 - carryDepth) * endPedal * 0.76) * (1 - 0.94 * silenced)
    // 句中短促的辅音可以由半踏板带过。每次只减轻原来的制音，
    // 松键后仍沿用手弹的释放时间，不在下一击前把旧音拉响。
    const ending =
      natural && pedalDepth
        ? {
            ...natural,
            from: natural.from + 0.4 * pedalDepth * (natural.end - natural.from),
            gain: natural.gain ** (1 - pedalDepth),
          }
        : natural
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
    const contour =
      vocal && pianoNote && curve
        ? pianoContour(curve, pianoNote, ending, touchPlan, elapsed > 0, stroke?.decay)
        : undefined
    const touchGain = contour && context.createGain()
    function shape(at: number, offset: number, rate: number) {
      if (!contour || !touchGain) return
      const param = touchGain.gain
      param.cancelScheduledValues(at)
      let i = 0
      while (i < contour.length && contour[i]!.time <= offset) i++
      const prev = contour[Math.max(0, i - 1)]!
      const next = contour[i]
      const db =
        i && next
          ? prev.db + ((next.db - prev.db) * (offset - prev.time)) / (next.time - prev.time)
          : prev.db
      param.setValueAtTime(10 ** (db / 20), at)
      for (; i < contour.length; i++) {
        const point = contour[i]!
        param.exponentialRampToValueAtTime(10 ** (point.db / 20), at + (point.time - offset) / rate)
      }
    }
    let voiceOutput: AudioNode = damper ?? envelope
    if (touchGain) {
      voiceOutput = voiceOutput.connect(touchGain)
      shape(start, pianoNote?.offset ?? 0, speed)
    }
    voiceOutput
      .connect(gate)
      .connect(recorded ? vocalRoom! : pianoLead ? leadRoom! : withPedal ? pianoRoom! : room)
    const nodes: AudioScheduledSourceNode[] = [source]
    // 钢琴不弯音。原唱从邻音滑进来的字头轻触，让音身接住元音，
    // 清晰落在键上的字头则保留槌声。示范与手动按键使用同一条曲线。
    const glide =
      pianoLead && curve ? Math.min(1, Math.max(0, (Math.abs(curve.cents[0] ?? 0) - 50) / 95)) : 0
    const join = pianoLead ? (curve?.pianoJoinDb ?? 0) / 2 : 0
    const hammerLevel =
      phrased && !elapsed && source.buffer
        ? hammerGain(source.buffer) *
          10 ** (-(bodyLift + join + 1.8 * glide * entry * (1 - soft)) / 20)
        : 1
    const hammerDb = vocal?.hammerDb ?? 0
    const strikeDb =
      (layer
        ? 0.84 * hammerDb +
          0.5 -
          0.85 * repeated -
          0.3 * contact -
          0.14 * depth -
          (vocal?.hammerTrimDb ?? 0)
        : recorded
          ? 0.88 * hammerDb + 0.72 - 0.65 * repeated
          : hammerDb) -
      1.6 * feather
    const strike = layer
      ? 10 **
        (Math.min(
          1.25,
          Math.max(-1.8, strikeDb * 0.36 - 0.24 - 0.18 * color * (vocal?.headShade ?? 0)),
        ) /
          20)
      : !elapsed && vocal
        ? hammerLevel * 10 ** (strikeDb / 20)
        : hammerLevel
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
    } else if (hammerLevel < 1 || strike !== hammerLevel || support > 1 || stroke?.attackTrimDb) {
      // 字头的轻重在琴槌离弦前回到采样自身的力度。独立于制音踏板，
      // 极短按键提前抬起、暂停或换速时不会因后续的回升重新发声。
      const hammer = context.createGain()
      const lift = 0.18 / base
      // 高音弦在前 300 毫秒已明显衰减，踏板托音要赶在这里，不能等到循环点。
      const supportAt = withPedal && unit > 550 ? Math.min(sustainTime, 0.34 / base) : sustainTime
      const portion = Math.max(0, Math.min(1, (elapsed - lift) / (supportAt - lift)))
      const contactGain = strike * 10 ** (-(stroke?.attackTrimDb ?? 0) / 20)
      hammer.gain.value = elapsed ? support ** portion : contactGain
      if (!elapsed) {
        if (contactGain < strike) {
          // 跟随实录琴槌的时间，不移动落键，也不把制音器重新打开。
          hammer.gain.setValueAtTime(contactGain, start + 0.012 / base)
          hammer.gain.linearRampToValueAtTime(strike, start + 0.04 / base)
        } else hammer.gain.setValueAtTime(strike, start + (hammerHold * 0.5) / base)
        hammer.gain.linearRampToValueAtTime(hammerLevel, start + hammerHold / base)
        hammer.gain.linearRampToValueAtTime(1, start + hammerEnd / base)
      }
      if (support > 1 && elapsed < supportAt) {
        hammer.gain.setValueAtTime(support ** portion, start + Math.max(0, lift - elapsed))
        hammer.gain.exponentialRampToValueAtTime(support, start + supportAt - elapsed)
      }
      filtered.connect(hammer).connect(envelope)
    } else filtered.connect(envelope)
    let forgetString: (() => void) | undefined
    nodes.forEach((node) => {
      if (node === source) {
        let skip = elapsed ? Math.min(source.loopStart, Math.max(0.045, elapsed * base)) : 0
        if (stroke && plan && pianoNote && source.buffer) {
          const strings = manual ? handStrings : scheduledStrings
          const previous = plan.stringFrom === undefined ? undefined : strings.get(plan.stringFrom)
          if (!elapsed && previous?.midi === midi)
            skip = stringOffset(previous, source.buffer, unit, base, start)
          if (manual) handStrings.clear()
          const played = { start, midi, buffer: source.buffer, speed: base, offset: skip }
          strings.set(pianoNote.start, played)
          forgetString = () => {
            // 撤销的采样晚于新采样创建才结束时，保留同一位置的新声部。
            if (strings.get(pianoNote.start) === played) strings.delete(pianoNote.start)
          }
          source.onended = forgetString
        } else if (manual) handStrings.clear()
        begin(start, voiced && tone === 'saxophone' ? 0.055 : skip)
      } else node.start(start)
      node.stop(tail)
    })
    const lift: Release = () => {
      if (!manual) forgetString?.()
      const now = context.currentTime
      if (backingDb !== undefined && now < start) mix.cancelBalance(start)
      if (now >= tail) return
      const fade = manual ? Math.max(now, start + Math.max(attack, 0.025)) : now
      let until = tail
      // 只延续用户亲手按过的音。手指交叠时，前一键松开后直接收弦。
      const connect = guided && press === lastPress
      if (connect || (manual && withPedal)) {
        // 用实际持键时长限制自动踏板。轻点不能托住整颗长音。
        const written = connect ? pianoNote.seconds / speed : (options.written ?? 0)
        const grace = connect
          ? Math.min(0.47, Math.max(0.065, (fade - start) * 0.72))
          : Math.max(0.22, Math.min(0.46, (fade - start) * 0.7))
        const remaining = Math.max(0, pedal + Math.min(grace, start + written - fade))
        if (fade + remaining < tail - release) {
          envelope.gain.cancelScheduledValues(fade)
          finishAt(fade, remaining, speed)
          until = tail
        }
      } else {
        const seconds = manual && !voiced ? release : 0.045
        gate.gain.setTargetAtTime(0, fade, seconds / 6)
        until = Math.min(tail, fade + seconds)
      }
      if (manual && phrased)
        dampers.set(midi, {
          until,
          gain: gate.gain,
          pedal: withPedal ? 'chord' : connect ? 'lead' : undefined,
          repeatAt:
            connect && pianoNote.repeat && pianoNote.recordedNext && pianoNote.gap < 0.025
              ? until - release
              : undefined,
        })
      nodes.forEach((node) => node.stop(now < start ? now : until))
    }
    if (pianoNote && !manual) {
      // 变速只重排制音时刻，沿用同一采样和原来的自然衰减斜率。
      lift.retime = (at, offset, rate) => {
        if (at >= tail) return
        taper(at, offset, rate)
        shape(at, offset, rate)
        envelope.gain.cancelScheduledValues(Math.max(start + rise, at) + 1e-6)
        finishAt(at, Math.max(0, (pianoNote.seconds - offset) / rate - pianoNote.advance), rate)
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
    if (tone === 'piano') mix.resetBalance()
    releasePedal()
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
    picking = false,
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
        const advance = instrumental ? instrumentalAhead : 0
        const attack = offset > 0 ? start : Math.max(context.currentTime, start - advance)
        return voice(
          note.midi,
          attack,
          Math.max(0.01, held + start - attack - advance),
          note.velocity,
          {
            lead: true,
            picking,
            curve: note.expression,
            speed,
            pianoNote: {
              advance,
              offset,
              ...pianoJoin(note, track[index + 1], instrumental),
            },
          },
        )
      }
      const strength = note.velocity * (1 - offset / note.seconds)
      return voice(note.midi, start, held + 0.07, strength, {
        curve: tone === 'piano' ? undefined : note.expression,
      })
    })
  }

  function playKey(
    midi: number,
    velocity = 80,
    curve?: Expression,
    speed = 1,
    lead = false,
    guide?:
      | { seconds: number; lift: number }
      | { note: DemoEvent; next: DemoEvent | undefined }
      | { fixedGrand: true },
  ) {
    const pedal = guide && 'lift' in guide ? guide : undefined
    const pianoNote =
      lead &&
      tone === 'piano' &&
      vocalExpression(curve) &&
      guide &&
      'note' in guide &&
      guide.note.midi === midi
        ? { advance: 0, offset: 0, ...pianoJoin(guide.note, guide.next) }
        : undefined
    return voice(midi, context.currentTime, 60, velocity, {
      manual: true,
      // 关闭自动力度只保留实录琴的选层，不附带力度曲线、踏板或滑音。
      fixedGrand: !!guide && 'fixedGrand' in guide,
      pianoNote,
      curve,
      speed,
      lead,
      pedal: pedal && pedal.lift / speed,
      written: pedal && pedal.seconds / speed,
    })
  }
  return {
    context,
    beginTake,
    play,
    playDemo,
    playKey,
    releasePedal,
    playBand,
    changeTone,
    setRecording: mix.setRecording,
    recordingBus: mix.recordingBus,
    volume: output.gain,
  }
}
