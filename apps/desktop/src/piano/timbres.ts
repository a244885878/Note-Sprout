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
  erhu: '二胡',
  guzheng: '古筝',
  dizi: '竹笛',
}

export type Tone = keyof typeof toneLabels
export const toneFamilies: { label: string; tones: Tone[] }[] = [
  { label: '键盘', tones: ['piano', 'epiano', 'organ'] },
  { label: '中国民乐', tones: ['erhu', 'guzheng', 'dizi'] },
  { label: '吉他与贝斯', tones: ['acoustic', 'electric', 'bass'] },
  { label: '弦乐', tones: ['violin', 'cello', 'harp'] },
  { label: '木管', tones: ['flute', 'clarinet', 'saxophone'] },
  { label: '铜管', tones: ['trumpet', 'horn', 'trombone'] },
  { label: '敲击', tones: ['box', 'marimba', 'vibraphone'] },
]

interface Timbre {
  gain: number
  attack: number
  release: number
  // 录音本身已有衰减，仅在长按时逐渐收掉循环的尾声。未指定则跟随气息持续。
  decay?: number
}

export const timbres: Record<Tone, Timbre> = {
  piano: { gain: 1.35, attack: 0.002, release: 0.24, decay: 5.8 },
  epiano: { gain: 1.18, attack: 0.002, release: 0.21, decay: 5.4 },
  organ: { gain: 0.91, attack: 0.008, release: 0.21 },
  acoustic: { gain: 1.27, attack: 0.001, release: 0.22, decay: 3.5 },
  electric: { gain: 1.1, attack: 0.002, release: 0.19, decay: 4.3 },
  bass: { gain: 1.37, attack: 0.002, release: 0.1, decay: 3.1 },
  violin: { gain: 0.96, attack: 0.014, release: 0.15 },
  cello: { gain: 1.07, attack: 0.018, release: 0.17 },
  harp: { gain: 1.35, attack: 0.002, release: 0.44, decay: 3 },
  flute: { gain: 1, attack: 0.012, release: 0.11 },
  clarinet: { gain: 0.94, attack: 0.008, release: 0.1 },
  saxophone: { gain: 1.05, attack: 0.009, release: 0.13 },
  trumpet: { gain: 0.91, attack: 0.008, release: 0.11 },
  horn: { gain: 1.06, attack: 0.018, release: 0.18 },
  trombone: { gain: 0.96, attack: 0.011, release: 0.12 },
  box: { gain: 1.08, attack: 0.001, release: 0.38, decay: 2.5 },
  marimba: { gain: 1.28, attack: 0.001, release: 0.19, decay: 1.2 },
  vibraphone: { gain: 1.1, attack: 0.002, release: 0.31, decay: 4.2 },
  erhu: { gain: 0.95, attack: 0.01, release: 0.16 },
  guzheng: { gain: 0.78, attack: 0.003, release: 0.38, decay: 4.6 },
  dizi: { gain: 0.94, attack: 0.012, release: 0.12 },
}
