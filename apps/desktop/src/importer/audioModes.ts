import type { ImportOptions } from '../transcribe/separate'

export type AudioMode = ImportOptions['mode']
export const audioModes: { label: string; value: AudioMode }[] = [
  { label: '自动', value: 'auto' },
  { label: '人声分轨', value: 'song' },
  { label: '器乐分轨', value: 'instrumental' },
  { label: '独奏 / 哼唱', value: 'solo' },
]

export const audioTips: Record<AudioMode, string> = {
  auto: '有歌声时提取人声旋律，纯音乐尝试分离主奏。清晰的单旋律可跳过分轨。',
  song: '分离人声与原曲伴奏，适合有人演唱的歌曲。',
  instrumental: '从合奏中找主旋律，保留其他乐器伴奏。多个声部同奏时可能留有原声。',
  solo: '直接识别单旋律，跳过分轨。适合清唱、哼唱和独奏。',
}
export function audioTip(mode: AudioMode) {
  return audioTips[mode] + (mode === 'solo' ? '' : '首次分轨需加载约 190 MB。')
}
export function audioStage(progress: number | 'review') {
  if (progress === 'review') return '正在复核人声旋律与衔接'
  if (progress < 14) return '正在加载分轨模型'
  if (progress < 97) return '正在本机分离声部'
  if (progress < 98) return '正在识别音符与和弦'
  if (progress < 99) return '正在核对主奏音高'
  return '正在保留其他乐器伴奏'
}
