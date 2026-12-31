export function elapsed(value: number) {
  const s = Math.max(0, Math.floor(value))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
export function size(bytes: number) {
  return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'
}
