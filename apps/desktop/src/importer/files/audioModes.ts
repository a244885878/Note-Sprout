import type { Download } from '../../transcribe/pipeline/resources'
import type { ImportOptions } from '../../transcribe/pipeline/separate'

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
  return audioTips[mode] + (mode === 'solo' ? '' : '首次分轨需加载约 200 MB。')
}
export type ReviewProgress = 'pitch' | 'review' | { piano: Download } | { pitch: Download }
export type AudioProgress = number | ReviewProgress | (Download & { model: number })

export function audioProgress(value: number, download?: Download): AudioProgress {
  return download ? { model: value, ...download } : value
}

export function audioPercent(progress: AudioProgress) {
  if (typeof progress === 'number') return progress
  if (progress === 'pitch') return 98
  if (progress === 'review') return 99
  return 'model' in progress ? progress.model : 98
}

export function audioStage(progress: AudioProgress) {
  if (progress === 'pitch') return '正在核对人声音高'
  if (progress === 'review') return '正在复核人声旋律与衔接'
  if (typeof progress === 'object' && 'pitch' in progress) return '正在加载音高分析资源'
  if (typeof progress === 'object')
    return 'piano' in progress ? '正在加载钢琴采样' : '正在加载分轨模型'
  if (progress < 14) return '正在加载分轨模型'
  if (progress < 97) return '正在本机分离声部'
  if (progress < 98) return '正在识别音符与和弦'
  if (progress < 99) return '正在核对主奏音高'
  return '正在保留其他乐器伴奏'
}

export function downloadSize(progress: AudioProgress) {
  if (typeof progress !== 'object') return ''
  const { received, total } =
    'piano' in progress ? progress.piano : 'pitch' in progress ? progress.pitch : progress
  const mb = (n: number) => Math.round(n / 1e5) / 10
  return (received < 50000 ? '< 0.1' : mb(received).toFixed(1)) + ' / ' + mb(total) + ' MB'
}
