// 只接受预先登记的钢琴实验。原生核心按位开启独立效果。
const settings = {
  original: 0,
  tune: 1,
  decay: 2,
  sustain: 3,
  pedal25: 8,
  pedal50: 16,
  pedal75: 24,
  resonance: 32,
} as const
export type Piano = keyof typeof settings

export function isPiano(value: unknown): value is Piano {
  return typeof value === 'string' && Object.hasOwn(settings, value)
}

export function profile(value: Piano) {
  return settings[value]
}
