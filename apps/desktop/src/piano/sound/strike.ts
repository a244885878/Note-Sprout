import { bandWindow } from '../../band/recording/recordingPcm'
import type { DemoEvent } from '../../library/score/phrasing'
import { articulation, maskedAttack, onBeat, phraseTouch } from '../demo/articulation'
import type { Layer } from './grand'
import { addContour } from '../demo/vocalPiano'
import { frequency as pitchHz } from '@notesprout/music-theory'

const unit = (x: number) => Math.min(1, Math.max(0, x))
type Strike = ReturnType<typeof articulation> & {
  midi: number
  phrase: ReturnType<typeof phraseTouch>
  backing: number
  drum: number
  clearing: number
  maskDb: number
  high: number
  masked: number
  shadeDb: number
  touch: number
  pairDb: number
}

// 轻触由上一字的收声和这次落键的力度决定。换气、跳进和手工改过的
// 音符截断连奏。始终用谱面位置判断，从中途开始也能得到相同的触键。
function join(note: DemoEvent, prev: DemoEvent) {
  const interval = note.start - prev.start
  const gap = interval - prev.seconds
  const close =
    unit((0.58 - interval) / 0.19) *
    unit((0.14 - gap) / 0.09) *
    unit((7 - Math.abs(note.midi - prev.midi)) / 3)
  const linked = unit(1 - (prev.expression?.pianoDipDb ?? 6) / 7)
  const lighter = unit(0.5 + (prev.velocity - note.velocity) / 28)
  const weak = unit((77 - note.velocity) / 25)
  const contact = unit(close * (0.68 + 0.32 * linked) * (0.54 + 0.38 * lighter + 0.22 * weak))
  // 相邻两键的补偿一加一减，每对最多 0.156 dB，保留原来的重音。
  const transfer = 0.006 * close * Math.max(-26, Math.min(26, note.velocity - prev.velocity))
  return { contact, transfer }
}

// 只在有本机分轨的演奏开始时测量，播放器不持有伴奏 PCM，也不写回谱面。
export function planStrikes(track: readonly DemoEvent[], samples: DataView) {
  const strikes = new Map<number, Strike>()
  const levels = track.map((note) =>
    note.expression?.backingDb === undefined
      ? undefined
      : bandWindow(samples, note.start, note.seconds, 'hammer'),
  )
  for (const [i, note] of track.entries()) {
    const hit = levels[i]
    if (!hit) continue
    const backing = hit.level
    const prev = levels[i - 1] === undefined ? undefined : track[i - 1]
    const next = levels[i + 1] === undefined ? undefined : track[i + 1]
    // 低音和琴槌频段同时很响才需要避让。另看整段伴奏的响度，
    // 避免在鼓的间隙里把听上去仍很响的扫弦误判成安静段落。
    const density = unit(((note.expression?.backingDb ?? -25) + 25) / 3)
    // 拍手和短军鼓可能只占开头几十毫秒，整段平均会漏掉它们。
    const head = backing > -35 && note.seconds > 0.05 ? hit.head : backing
    const band = unit((Math.max(backing, head - 3) + 33) / 6) * unit((71 - note.midi) / 8)
    const kick = band > 0 ? bandWindow(samples, note.start, note.seconds, 'bass') : undefined
    const low = kick?.level
    const front = kick && head > -30 ? kick.head : -100
    const overlapBass =
      low === undefined
        ? 0
        : band *
          Math.max(
            unit((low + 17.5) / 5.5),
            0.82 * unit((front + 21) / 5) * unit((head + 30) / 6),
            0.82 * density * unit((low + 25) / 5),
          )
    const treble = overlapBass
      ? (bandWindow(samples, note.start, note.seconds, 'rim')?.level ?? -100)
      : -100
    const sharp = unit((treble + 26) / 5)
    const snap = unit((head + 28) / 5) * unit((head - backing - 1) / 2)
    const high = Math.max(sharp, snap, unit((Math.max(backing, head - 1) + 24) / 5) * 0.5)
    const softBeat = unit((69 - note.velocity) / 14)
    // 分块复听时只有钢琴。原本被底鼓和中高频同时盖住的弱键，
    // 若按裸琴的响度再平衡，会抵消演奏时保留下来的音身。
    const maskDb = kick
      ? 1.9 * band * softBeat * unit((Math.max(kick.level, kick.head - 0.65) + 15.65) / 4.7)
      : 0
    const weak = unit(
      (-0.3 -
        (note.expression?.pianoBalanceDb ?? 0) -
        0.6 * (note.expression?.pianoAccentDb ?? 0)) /
        1.85,
    )
    const drum = overlapBass * unit(0.15 + 0.9 * softBeat + 0.22 * weak + 0.55 * high)
    const space = (1 - density) * (1 - drum) * unit((-19.5 - backing) / 6)
    const gesture = articulation(note, prev, next, space)
    // 鼓点与触键分别测量，避让鼓点时也保留滑出与同键收声。
    const later =
      kick && drum && note.velocity < 68 && note.seconds > 0.125 && note.seconds < 0.48
        ? bandWindow(samples, note.start + 0.108, note.seconds - 0.108, 'bass')
        : undefined
    const clearing =
      kick && later ? unit((kick.head - later.level - 3) / 7) * unit((kick.head + 21) / 5) : 0
    const masked = maskedAttack(note, head, backing, drum)
    const beat = onBeat(note, drum, high, clearing, masked)
    const motion =
      beat && gesture.motion ? addContour(gesture.motion, beat) : (beat ?? gesture.motion)
    const phrase = phraseTouch(track, i, backing, drum)
    const stroke = {
      ...gesture,
      midi: note.midi,
      phrase,
      motion,
      backing,
      drum,
      high,
      masked,
      clearing,
      maskDb,
      shadeDb: 0,
      touch: 0,
      pairDb: 0,
    }
    strikes.set(note.start, stroke)
    const previous = prev && strikes.get(prev.start)
    if (!prev || !previous) continue
    const { contact, transfer } = join(note, prev)
    previous.pairDb += transfer
    const soft = contact * unit((-23 - backing) / 7)
    // 连唱同键时旧弦尚在振动，只柔化高频。短音很快就会制音，
    // 保留大部分起音，避免连续两次减弱同一个字。
    const linked = prev.midi === note.midi ? unit(1 - (prev.expression?.pianoDipDb ?? 3) / 3) : 0
    const short = unit((0.275 - note.seconds) / 0.105)
    stroke.touch = 0.7 * soft * (1 - linked) * (1 - 0.85 * short)
    stroke.shadeDb = (10 + 3 * (note.repeatTouch ?? 0)) * soft
    stroke.pairDb = -transfer
  }
  return strikes
}

type Sample = Pick<AudioBuffer, 'duration' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>
const attacks = new WeakMap<Sample, { attack: number; early: number; fall: number }>()

// 实录前几毫秒几乎无声。同样力度的不同琴键，实际击弦相对音身
// 仍会相差数分贝。按采样自身的时间测一次，不受移调和声卡采样率影响。
function response(buffer: Sample) {
  const saved = attacks.get(buffer)
  if (saved !== undefined) return saved
  if (!(buffer.duration >= 0.09)) return { attack: 0, early: 0, fall: 0 }
  function power(start: number, stop: number) {
    const first = Math.round(buffer.sampleRate * start)
    const last = Math.round(buffer.sampleRate * stop)
    let total = 0
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel)
      for (let i = first; i < last; i++) total += data[i]! ** 2
    }
    return 10 * Math.log10(total / Math.max(1, last - first) + 1e-5)
  }
  const full = buffer.duration >= 0.365
  const body = full ? power(0.02, 0.14) : 0
  const limit = (x: number) => Math.max(-5, Math.min(2, x))
  const tone = {
    attack: power(0.006, 0.023) - power(0.035, 0.088),
    early: full ? limit(body - power(0.108, 0.176) - 1.1) : 0,
    fall: full ? limit(body - power(0.22, 0.365) - 3.4) : 0,
  }
  attacks.set(buffer, tone)
  return tone
}

// 三档采样在同一响度下的高频差和搁架滤波后的功率补偿。
const layers = {
  gentle: { color: -3.6, cost: 0.097, limit: 9.5, frequency: 1010 },
  normal: { color: 0, cost: 0.127, limit: 7.5, frequency: 1230 },
  firm: { color: 1.8, cost: 0.164, limit: 7.5, frequency: 1230 },
}

export function pianoStrike(
  plan: Strike,
  layer: Layer,
  buffer: Sample,
  velocity: number,
  accent: number,
  balance: number,
) {
  // 看伴奏在击弦时能盖住多少泛音。较弱的琴键多保留些高频，
  // 强击则限制提亮。力度转分贝与主奏的 (velocity / 80) ** 1.25 同斜率。
  const { color, cost, limit, frequency } = layers[layer]
  const { backing, pairDb, drum, high, relax, phrase } = plan
  const force = unit((velocity - 56) / 24)
  const strength = Math.max(-7, Math.min(2, 25 * Math.log10(velocity / 70)))
  const margin = backing + 25.3 - strength - 0.82 * (accent + balance) - color
  const presence = Math.min(limit, Math.max(0, margin * 1.15)) * unit((backing + 30) / 6)
  const tone = response(buffer)
  const room = Math.max(phrase.room, relax) * (1 - drum) * unit((backing + 56) / 12)
  const touch = layer === 'gentle' ? 0.4 * plan.touch : plan.touch
  const headShade = (layer === 'gentle' ? 0.64 : 1) * plan.shadeDb
  // 连击采用同一层实录，按原声的收尾和本次击弦的实际强弱调整触键。
  // 只收起音最硬的部分，避免琴槌消失后音身突然变亮。
  const hammer = Math.max(0.85, Math.min(9, 4.85 + tone.attack + 0.28 * accent))
  const contact = unit(headShade + room)
  const shadeDb =
    headShade * (1 - 0.22 * room) + contact * (1.26 * phrase.flow + 2.27 * phrase.touch)
  const attackTrimDb =
    touch * hammer * (1 - 0.65 * room) + contact * (0.65 * phrase.flow + 1.1 * phrase.touch)
  // 连唱时若把起音的泛音全部压到音身之下，会听成先闷后亮。
  // 按同句内可听清的程度保留琴槌，在一次触键内逐渐回到柔和的音身。
  const clear = unit(1.6 * phrase.room) * (1 - drum) * unit((backing + 56) / 12)
  const decay = {
    early: room * (0.56 * tone.early + 0.18),
    fall: room * (0.56 * tone.fall + 0.36),
    pulse: 0.7 * clear,
  }
  // 结合落键力度与曲谱里的实测增益，避免让已经足够响的琴键再加重。
  const weak =
    0.68 * unit((69 - velocity) / 15) +
    0.32 * unit((0.48 - strength - 0.64 * (accent + balance)) / 3.1)
  const cover = unit((67 - velocity) / 13)
  // 军鼓或拍手盖住字头时，短促地突出中高频。低鼓持续更久，
  // 让受影响的弱音保留一部分中频到制音前，两者不叠加到重击上。
  const clap = drum * high * unit((74 - velocity) / 12)
  const bass = drum * (1 - high) * cover
  const snare = high * (3.23 + 3.2 * unit((88 - velocity) / 16)) * unit((88 - velocity) / 4)
  const focusDb = drum * Math.max(weak * 9.6, snare) + 2.38 * clap
  const focusHz = 745 + 725 * high * (1 - 0.8 * cover) + 245 * clap
  const hush = unit(0.65 * phrase.flow + 0.58 * phrase.touch)
  const light = unit(0.6 + 0.115 * strength - 0.16 * phrase.reply)
  const transientDb =
    0.56 * room * light * (1 - hush) + (1.54 + 2.52 * high) * drum + 1.95 * clap + 0.68 * bass
  const body = (layer === 'firm' ? 0.7 : 1) * presence
  const overlap = drum * unit((body + focusDb + transientDb) / 6)
  const firm = unit((velocity - 55) / 17) * unit((0.96 - high) / 0.46)
  const bodyDb =
    room * (0.43 + 0.21 * light - 0.65 * phrase.touch) +
    body * (1 - 0.17 * overlap * force) +
    (1.52 + 1.45 * weak + 0.56 * high) * drum * (1 - 0.4 * firm)
  const tailDb = bodyDb * (1 - (0.38 + 0.28 * force) * overlap * (1 - 0.75 * bass))
  const cutoff =
    6800 -
    (2220 + 620 * unit((velocity - 56) / 14) * (1 - high)) *
      Math.min(1, overlap * (1 + 0.4 * force)) -
    1180 * room

  // 在同一击内抵消滤波、余振及触键带来的响度变化，不写主奏和伴奏推子。
  const shelfCost = cost * (bodyDb + 0.19 * transientDb) * (0.7 + 0.044 * bodyDb)
  const focusCost = (0.37 + 0.017 * focusDb) * focusDb
  const percussion =
    drum *
      (3.16 * weak -
        0.94 * high * weak -
        0.95 * force -
        1.21 +
        1.98 * high * force +
        0.6 * cover -
        0.4 * firm +
        0.3 * unit((77 - velocity) / 12) +
        0.32 * high) +
    clap * (1.46 - 1.43 * unit((-19 - backing) / 7)) -
    bass * (0.68 + 0.6 * unit((48 - velocity) / 8))
  const weight = Math.max(
    -2.3,
    Math.min(1.65, 0.42 * strength + 0.45 * phrase.charge + 0.24 * accent),
  )
  const arc =
    0.45 * phrase.trimDb +
    room * (0.18 * weight - 0.32 * unit((58 - plan.midi) / 7) - 0.19 + 0.35 * phrase.short) +
    0.32 * phrase.touch
  // 军鼓和强击同拍时，弱音需要的清晰度已经足够。收住琴槌，
  // 让琴身接过去，避免鼓点上又多一层硬重音。
  const strong =
    drum * high * unit((velocity - 59) / 13) +
    0.62 * unit((bodyDb - 2.4) / 4) * unit((velocity - 54) / 9) * (1 - high)
  // 强档实录的高频比中档突出。只在同句回到原键时收一点，
  // 让轻重由手指的力度表达，不让每一次重音都带着相同的金属声。
  const soften = layer === 'firm' ? phrase.repeated : 0
  // 军鼓遮住琴头时只给前几十毫秒留出亮度。底鼓盖住轻键时，
  // 让原来的宽峰靠近低次泛音，避免中高频越叠越尖。
  const hammerDb = clear * (2 + 0.62 * shadeDb) + 4.5 * plan.masked * high
  const mellow = clear + 0.12 * bass * bodyDb
  const focusCenter = focusHz - 125 * strong
  const trimDb =
    0.14 * mellow -
    0.023 * hammerDb -
    0.25 * bass +
    0.4 * soften -
    0.46 * plan.masked +
    0.2 * strong +
    pairDb +
    percussion -
    shelfCost -
    focusCost +
    0.032 * attackTrimDb +
    0.01 * shadeDb +
    arc -
    (plan.stringFrom === undefined ? 0 : 0.2) -
    0.23 * plan.pedal -
    0.52 * plan.lift
  return {
    frequency,
    cutoff,
    edgeDb: 4.36 * plan.masked,
    edgeHz: Math.min(1820, Math.max(1340, 7.4 * pitchHz(plan.midi))),
    bodyDb: bodyDb - strong - 3.6 * soften - mellow,
    tailDb: tailDb - 0.5 * strong + bass * plan.clearing - 3.6 * soften - mellow,
    hammerDb,
    shadeDb: shadeDb + 2.1 * strong,
    attackTrimDb: attackTrimDb * (1 - 0.3 * clear),
    trimDb,
    focusDb,
    focusHz: focusCenter - 0.75 * bass * Math.max(0, focusCenter - 520),
    clap,
    bass,
    transientDb: transientDb * (1 - 0.18 * force * high),
    overlap,
    decay,
  }
}

// 同一只高架滤波器控制起音和音身，中途续播时只还原音身。
export function colorStrike(
  source: AudioNode,
  {
    frequency,
    bodyDb,
    shadeDb,
    focusDb,
    focusHz,
    edgeDb,
    edgeHz,
    clap,
    bass,
    hammerDb,
    transientDb,
    tailDb,
    overlap,
  }: ReturnType<typeof pianoStrike>,
  start: number,
  resumed: boolean,
) {
  if (focusDb > 0.1) {
    const focus = source.context.createBiquadFilter()
    focus.type = 'peaking'
    focus.frequency.value = focusHz
    focus.Q.value = 0.93
    const tail = (0.4 + 0.32 * bass) * focusDb
    focus.gain.value = tail
    if (!resumed) {
      focus.gain.setValueAtTime((1.06 - 0.14 * overlap) * focusDb, start)
      focus.gain.linearRampToValueAtTime((1.04 - 0.05 * overlap) * focusDb, start + 0.033)
      focus.gain.linearRampToValueAtTime(focusDb, start + 0.054)
      focus.gain.linearRampToValueAtTime(tail, start + 0.131 + 0.035 * bass)
    }
    source = source.connect(focus)
  }
  // 只在鼓点和字头重叠时补出中高次谐波，随后回到原来的琴身。
  // 续播跳过起音，避免暂停后又响一声琴槌。
  if (!resumed && edgeDb > 0.1) {
    const edge = source.context.createBiquadFilter()
    edge.type = 'peaking'
    edge.frequency.value = edgeHz
    edge.Q.value = 1.28
    edge.gain.setValueAtTime(edgeDb, start)
    edge.gain.setValueAtTime(edgeDb, start + 0.029)
    edge.gain.linearRampToValueAtTime(0, start + 0.075)
    source = source.connect(edge)
  }
  const shade = !resumed && (shadeDb > 0.1 || transientDb > 0.1 || hammerDb > 0.1)
  if (Math.abs(bodyDb) <= 0.1 && Math.abs(tailDb) <= 0.1 && !shade) return source
  const shelf = source.context.createBiquadFilter()
  shelf.type = 'highshelf'
  shelf.frequency.value = frequency
  shelf.gain.value = tailDb
  if (shade) {
    const head = bodyDb - shadeDb + hammerDb
    const peak = head + transientDb
    const body = bodyDb + (0.18 - 0.1 * overlap + 0.76 * clap + 0.21 * bass) * transientDb
    shelf.gain.setValueAtTime(head + 0.74 * transientDb, start)
    shelf.gain.linearRampToValueAtTime(peak, start + 0.019)
    // 取两个端点的插值，避免柔化过的连续琴键在 35 ms 又冒出一个亮峰。
    if (hammerDb > 0.1) shelf.gain.linearRampToValueAtTime(0.78 * peak + 0.22 * body, start + 0.035)
    shelf.gain.linearRampToValueAtTime(body, start + 0.058 - 0.0126 * overlap)
    if (transientDb)
      shelf.gain.linearRampToValueAtTime(tailDb, start + 0.107 - 0.014 * overlap + 0.026 * bass)
  }
  return source.connect(shelf)
}
