import type { Piano } from '../../../host/piano'
import type { BankMode } from '../../../host/samples'

import type { Performance } from '../../playback/performance'
export type Playing = Piano | BankMode | Performance
export type Subject = Playing | 'recorded'
export const experiments = {
  original: '网页与原生',
  tune: '长音音准',
  decay: '尾音衰减',
  sustain: '音准与衰减',
  layers: '多力度实录',
  recorded: '内置与实录',
  rotate: '同键轮换',
  keyUp: '独立松键声',
  pedal25: '浅踏板',
  pedal50: '半踏板',
  pedal75: '深踏板',
  resonance: '琴弦共鸣',
  dynamics: '乐句力度',
  articulation: '连奏与换气',
  phrasePedal: '乐句踏板',
  sections: '段落变化',
  ensemble: '综合演奏',
} satisfies Record<Subject, string>

export const depths = [
  { value: 'pedal25', label: '浅踏 25%' },
  { value: 'pedal50', label: '半踏 50%' },
  { value: 'pedal75', label: '深踏 75%' },
] as const

export const performanceHelp = {
  dynamics: '只变力度，保持采样、起止和伴奏不变。',
  articulation: '只变松键时机，保持力度、落键和伴奏不变。',
  phrasePedal: '只变踏板余响，换和弦与换气前收住。',
  sections: '按副歌标记调整强弱，保留原有落键与松键。',
  ensemble: '合并力度、松键、踏板和可用的段落变化。',
} satisfies Record<Performance, string>
export function isPerformance(name: Subject): name is Performance {
  return Object.hasOwn(performanceHelp, name)
}
export function isPedal(value: Subject) {
  return depths.some((option) => option.value === value)
}

export const subjects = Object.entries(experiments).flatMap(([value, label]) => {
  if (value === 'pedal50') return [{ value, label: '踏板深度' }]
  return isPedal(value as Subject) ? [] : [{ value, label }]
})

export const groupedSubjects = [
  {
    label: '原声和钢琴细节',
    options: subjects.filter(
      (s) => !isPerformance(s.value as Subject) && !withSamples(s.value as Subject),
    ),
  },
  { label: '乐句表现', options: subjects.filter((s) => isPerformance(s.value as Subject)) },
  { label: '本机实录', options: subjects.filter((s) => withSamples(s.value as Subject)) },
]
export function keyLabel(name: Subject) {
  if (name === 'resonance') return '共鸣试音'
  if (isPedal(name)) return '踏板试音'
  if (name === 'keyUp') return '松键试音'
  if (name === 'rotate') return '同键连击'
  return withSamples(name) ? '力度试键' : '长按试键'
}

export function keyHelp(name: Subject) {
  if (name === 'resonance') return '短按后连续敲击同一键，听停顿里的余响和下一击的起音。'
  if (isPedal(name)) return '短按三次，听松开后琴声能延续多久。'
  if (name === 'keyUp') return '依次短按、轻停和长按，留意松开时的余响。'
  return withSamples(name)
    ? '同一琴键由轻到重，连续弹奏六次。'
    : '同一琴键长按 5 秒，留意后半段的变化。'
}

export function withSamples(piano: Subject): piano is BankMode | 'recorded' {
  return piano === 'layers' || piano === 'recorded' || piano === 'rotate' || piano === 'keyUp'
}

export const descriptions = {
  layers: '同一套录音，比较固定一档和随力度换档。',
  recorded: '比较内置钢琴和本机多力度录音。',
  rotate: '相同力度下，比较重复播放首次录音和轮换多次录音。',
  keyUp: '比较同一架内置钢琴有无独立松键录音的差别。',
}

export function versionsFor(name: Subject) {
  if (isPedal(name)) return ['原有收音', experiments[name]]
  switch (name) {
    case 'ensemble':
      return ['原谱演奏', '综合演奏']
    case 'sections':
      return ['原谱力度', '段落变化']
    case 'phrasePedal':
      return ['原声收音', '乐句踏板']
    case 'articulation':
      return ['原谱松键', '连奏与换气']
    case 'dynamics':
      return ['原谱力度', '乐句力度']
    case 'original':
      return ['网页版', '桌面原生']
    case 'layers':
      return ['固定一档', '多力度实录']
    case 'recorded':
      return ['内置钢琴', '多力度实录']
    case 'rotate':
      return ['固定录音', '同键轮换']
    case 'keyUp':
      return ['原有尾音', '加入松键声']
    default:
      return ['原生原声', experiments[name]]
  }
}
