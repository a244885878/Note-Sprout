const score = {
  title: '计时练习',
  author: '音芽测试',
  bpm: 120,
  sections: [{ name: '时序', bars: ['C 1-3-2-5-', 'C 1-------'] }],
  phrasing: [
    [0, 450, 60, 74],
    [510, 900, 64, 80],
    [1000, 1800, 63, 55],
    [2000, 3000, 67, 60],
  ],
}
export const file = {
  name: 'time.notes.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(score)),
}
export const lyric = {
  name: 'time.lrc',
  mimeType: 'text/plain',
  buffer: Buffer.from('[00:00.00]第一拍\n[00:02.00]第二拍'),
}
export function backing(seconds = 4) {
  const b = Buffer.alloc(44 + 22050 * 4 * seconds)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(22050, 24)
  b.writeUInt32LE(88200, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(b.length - 44, 40)
  return { name: 'time.backing.wav', mimeType: 'audio/wav', buffer: b }
}
