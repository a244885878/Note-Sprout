// 原速秒数为步长，音高相对当前 MIDI 音符，力度相对该音的平均响度。
export type Expression = {
  step: number
  cents: number[]
  levels: number[]
  brightness?: number[]
  backingDb?: number
  // 长音连续滑到本键时分给前后两根弦的力度补偿，单位 dB。
  pianoJoinDb?: number
  // 本键相对相邻字头的轻重，只影响钢琴，不改写手弹力度或音高。
  pianoAccentDb?: number
  // 交界处原声相对两侧元音的衰减量，0 表示连续发声，缺省表示无法判断。
  pianoDipDb?: number
  // 同一乐句中实测的琴声偏差。正值分别表示加强本键、收弱字尾。
  pianoBalanceDb?: number
  pianoDampDb?: number
}

// 单文件转谱工具会将长录音的曲线降采样到 20、40 或 80 ms。
// 人声的亮度包络仍然存在，不能因此退回不带连奏控制的普通琴谱。
export const vocalExpression = (curve?: Expression) => curve?.step === 0.01 || !!curve?.brightness

export function readExpression(input: unknown, milliseconds: number): Expression | undefined {
  if (!input || typeof input !== 'object') return
  // 长曲导出时可把五个可选的钢琴参数合在一行。空位是 null，
  // 展开后仍逐项做范围检查，不让损坏的值进入 Web Audio。
  const packed =
    'piano' in input && Array.isArray(input.piano) && input.piano.length === 5
      ? (input.piano as unknown[])
      : []
  const {
    step,
    cents,
    levels,
    brightness,
    backingDb,
    pianoJoinDb = packed[0],
    pianoAccentDb = packed[1],
    pianoDipDb = packed[2],
    pianoBalanceDb = packed[3],
    pianoDampDb = packed[4],
  } = input as Partial<Expression>
  if (step !== 0.01 && step !== 0.02 && step !== 0.04 && step !== 0.08) return
  const length = Math.ceil(milliseconds / (step * 1000))
  if (
    !Array.isArray(cents) ||
    !Array.isArray(levels) ||
    cents.length !== length ||
    levels.length !== length ||
    !cents.every((n) => Number.isFinite(n) && Math.abs(n) <= 350) ||
    !levels.every((n) => Number.isFinite(n) && n >= 0.08 && n <= 1.2)
  )
    return
  const curve: Expression = { step, cents, levels }
  if (
    Array.isArray(brightness) &&
    brightness.length === length &&
    brightness.every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
  ) {
    curve.brightness = brightness
    if (
      typeof backingDb === 'number' &&
      Number.isInteger(backingDb) &&
      backingDb >= -96 &&
      backingDb <= 0
    )
      curve.backingDb = backingDb
    if (typeof pianoJoinDb === 'number' && pianoJoinDb > 0 && pianoJoinDb <= 4)
      curve.pianoJoinDb = pianoJoinDb
    if (typeof pianoAccentDb === 'number' && Math.abs(pianoAccentDb) <= 1.8)
      curve.pianoAccentDb = pianoAccentDb
    if (typeof pianoDipDb === 'number' && pianoDipDb >= 0 && pianoDipDb <= 30)
      curve.pianoDipDb = pianoDipDb
    if (curve.backingDb !== undefined) {
      if (typeof pianoBalanceDb === 'number' && Math.abs(pianoBalanceDb) <= 2.5)
        curve.pianoBalanceDb = pianoBalanceDb
      if (typeof pianoDampDb === 'number' && pianoDampDb >= -2.5 && pianoDampDb <= 5.5)
        curve.pianoDampDb = pianoDampDb
    }
  }
  return curve
}
