import type { Piano } from '../../host/piano'

export type Playing = Piano | 'layers' | 'rotate'
export type Subject = Playing | 'recorded'
export const experiments = {
  original: '网页与原生',
  tune: '长音音准',
  decay: '尾音衰减',
  sustain: '音准与衰减',
  layers: '多力度实录',
  recorded: '内置与实录',
  rotate: '同键轮换',
} satisfies Record<Subject, string>

export function withSamples(piano: Subject): piano is 'layers' | 'recorded' | 'rotate' {
  return piano === 'layers' || piano === 'recorded' || piano === 'rotate'
}

export const descriptions = {
  layers: '同一套录音，比较固定一档和随力度换档。',
  recorded: '比较内置钢琴和本机多力度录音。',
  rotate: '相同力度下，比较重复播放首次录音和轮换多次录音。',
}

export function versionsFor(name: Subject) {
  switch (name) {
    case 'original':
      return ['网页版', '桌面原生']
    case 'layers':
      return ['固定一档', '多力度实录']
    case 'recorded':
      return ['内置钢琴', '多力度实录']
    case 'rotate':
      return ['固定录音', '同键轮换']
    default:
      return ['原生原声', experiments[name]]
  }
}
