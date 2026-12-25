const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const

export function frequency(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12)
}

// 琴面始终保留 88 键。字母数字提示只是物理键盘在琴面上的映射。
export const pianoKeys = Array.from({ length: 88 }, (_, index) => {
  const midi = 21 + index
  const name = names[midi % 12]!
  return {
    midi,
    note: name + (Math.floor(midi / 12) - 1),
    black: name.endsWith('♯'),
  }
})

export const minOctave = -3
export const maxOctave = 3
export const octaveSpan = Math.floor((pianoKeys.length - 1) / 12)

// 只把超出琴面的音向内移整八度，保留音名，避免多个音被截成同一个边界键。
export function playableMidi(midi: number) {
  const low = pianoKeys[0]!.midi
  const high = pianoKeys.at(-1)!.midi
  if (midi < low) return midi + 12 * Math.ceil((low - midi) / 12)
  if (midi > high) return midi - 12 * Math.ceil((midi - high) / 12)
  return midi
}

const keycaps = 'ZSXDCVGBHNJMQ2W3ER5T6Y7UI9O0P'

export function keyboardMap(octave = 0) {
  if (!Number.isInteger(octave) || octave < minOctave || octave > maxOctave) {
    throw new RangeError('移区超出钢琴音域')
  }
  return Array.from(keycaps).flatMap((label, index) => {
    const midi = 48 + octave * 12 + index
    const key = pianoKeys[midi - 21]
    return key
      ? [{ ...key, label, code: /[0-9]/.test(label) ? 'Digit' + label : 'Key' + label }]
      : []
  })
}
