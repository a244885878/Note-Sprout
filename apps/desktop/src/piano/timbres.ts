export const toneLabels = {
  piano: '钢琴',
  box: '八音盒',
  acoustic: '民谣吉他',
  electric: '电吉他',
  violin: '小提琴',
  cello: '大提琴',
  epiano: '电钢琴',
  organ: '管风琴',
  bass: '电贝斯',
  harp: '竖琴',
  flute: '长笛',
  clarinet: '单簧管',
  saxophone: '萨克斯',
  trumpet: '小号',
  horn: '圆号',
  trombone: '长号',
  marimba: '马林巴',
  vibraphone: '颤音琴',
}

export type Tone = keyof typeof toneLabels
export const toneFamilies: { label: string; tones: Tone[] }[] = [
  { label: '键盘', tones: ['piano', 'epiano', 'organ'] },
  { label: '吉他与贝斯', tones: ['acoustic', 'electric', 'bass'] },
  { label: '弦乐', tones: ['violin', 'cello', 'harp'] },
  { label: '木管', tones: ['flute', 'clarinet', 'saxophone'] },
  { label: '铜管', tones: ['trumpet', 'horn', 'trombone'] },
  { label: '敲击', tones: ['box', 'marimba', 'vibraphone'] },
]

interface Timbre {
  partials: number[]
  attack: number
  gain: number
  // 持续发声的乐器按住时保留的音量比例。其余按自然时长衰减。
  sustain?: number
  duration?: number
  vibrato?: [rate: number, cents: number]
  // 琴弦高频衰减、铜管由暗变亮，以基频倍数表示起止截止频率。
  brightness?: [from: number, to: number, floor: number, seconds: number]
  // 独立于主音衰减的敲击泛音。
  strike?: [ratio: number, level: number, seconds: number]
}

export const timbres: Record<Tone, Timbre> = {
  piano: { partials: [1, 0.32, 0.15, 0.09, 0.07, 0.025, 0.01], attack: 0.006, gain: 0.32 },
  epiano: {
    partials: [1, 0.08, 0.13, 0.025, 0.04],
    attack: 0.007,
    gain: 0.24,
    duration: 4.2,
    strike: [6.1, 0.19, 0.48],
  },
  organ: {
    partials: [1, 0.78, 0.09, 0.52, 0.02, 0.14, 0, 0.23],
    attack: 0.026,
    gain: 0.138,
    sustain: 0.99,
  },
  acoustic: {
    partials: [1, 0.72, 0.33, 0.13, 0.04, 0.15, 0.14, 0.06, 0.03, 0.05],
    attack: 0.003,
    gain: 0.36,
    brightness: [14, 1.5, 720, 0.21],
  },
  electric: {
    partials: [1, 0.46, 0.68, 0.24, 0.32, 0.08, 0.17, 0.07, 0.14, 0.055, 0.08],
    attack: 0.009,
    gain: 0.2,
    duration: 5,
    sustain: 0.14,
    brightness: [14, 1.5, 1550, 0.21],
    vibrato: [4.7, 3],
  },
  bass: {
    partials: [1, 0.59, 0.13, 0.24, 0.047, 0.01, 0.08],
    attack: 0.011,
    gain: 0.21,
    duration: 3.4,
    sustain: 0.18,
    brightness: [9, 1.25, 168, 0.115],
  },
  violin: {
    partials: [1, 0.61, 0.45, 0.53, 0.32, 0.18, 0.22, 0.14, 0.2, 0.16, 0.12, 0.09, 0.06],
    attack: 0.085,
    gain: 0.194,
    sustain: 0.86,
    vibrato: [5.8, 11],
  },
  cello: {
    partials: [0.66, 1, 0.57, 0.37, 0.22, 0.12, 0.09, 0.044, 0.03],
    attack: 0.12,
    gain: 0.225,
    sustain: 0.86,
    vibrato: [4.7, 11],
  },
  harp: {
    partials: [1, 0.43, 0.18, 0.023, 0.095, 0.03, 0.035],
    attack: 0.004,
    gain: 0.27,
    duration: 4.8,
    brightness: [11, 1.65, 640, 0.32],
  },
  flute: {
    partials: [1, 0.073, 0.024, 0.012],
    attack: 0.068,
    gain: 0.112,
    sustain: 0.92,
    vibrato: [5.2, 7],
  },
  clarinet: {
    partials: [1, 0.025, 0.54, 0.015, 0.225, 0.02, 0.09, 0.01, 0.036],
    attack: 0.043,
    gain: 0.11,
    sustain: 0.93,
    brightness: [2.8, 8, 830, 0.085],
  },
  saxophone: {
    // 参考 VCSL 次中音萨克斯无颤音样本的中音区平均频谱，收敛二次泛音，保留基音辨识度。
    partials: [
      1, 0.92, 0.48, 0.088, 0.101, 0.093, 0.059, 0.038, 0.024, 0.016, 0.02, 0.018, 0.017, 0.01,
      0.009, 0.009,
    ],
    attack: 0.04,
    gain: 0.222,
    sustain: 0.78,
    vibrato: [5.1, 13],
  },
  trumpet: {
    partials: [0.68, 1, 0.86, 0.79, 0.65, 0.45, 0.34, 0.22, 0.17, 0.095, 0.057],
    attack: 0.033,
    gain: 0.184,
    sustain: 0.82,
    brightness: [1.35, 10, 1250, 0.078],
    vibrato: [5.7, 4],
  },
  horn: {
    partials: [1, 0.87, 0.34, 0.13, 0.055, 0.02],
    attack: 0.115,
    gain: 0.148,
    sustain: 0.95,
    brightness: [1.1, 3, 580, 0.2],
  },
  trombone: {
    partials: [0.8, 1, 0.62, 0.5, 0.19, 0.14, 0.06, 0.038],
    attack: 0.073,
    gain: 0.17,
    sustain: 0.87,
    brightness: [1.7, 6.5, 880, 0.115],
    vibrato: [4.35, 6],
  },
  box: { partials: [1, 0.07, 0.04, 0.34, 0.01, 0.04, 0.1], attack: 0.004, gain: 0.27 },
  marimba: {
    partials: [1, 0.024, 0.015, 0.09],
    attack: 0.003,
    gain: 0.24,
    duration: 1.2,
    strike: [4.02, 0.46, 0.18],
  },
  vibraphone: {
    partials: [1, 0.027, 0, 0.12],
    attack: 0.003,
    gain: 0.235,
    duration: 5.6,
    strike: [9.93, 0.15, 0.32],
  },
}
