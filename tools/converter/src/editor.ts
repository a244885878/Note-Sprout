import { voicings, type Chord } from '../../../apps/desktop/src/library/arrangement'
import type { Draft } from './score'
import { play, stop } from './preview'

export function element<T extends HTMLElement = HTMLInputElement>(id: string) {
  return document.getElementById(id) as T
}
function select(id: string) {
  return element<HTMLSelectElement>(id)
}
const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const pitchName = (n: number) => names[n % 12]! + String(Math.floor(n / 12) - 1)
const pitch = select('pitch'),
  velocity = element('velocity'),
  left = select('left'),
  right = select('right')
const notes = element('notes'),
  barNumber = element('bar'),
  lyric = element('lyric')
export const original = element<HTMLAudioElement>('original')
let draft: Draft | undefined
let bar = 0,
  offset = 0,
  playing = false
const measure = () => draft!.bars[bar]!
for (let i = 21; i <= 108; i++) pitch.add(new Option(pitchName(i), String(i)))
for (const chord of Object.keys(voicings)) {
  left.add(new Option(chord, chord))
  right.add(new Option(chord, chord))
}
pitch.add(new Option('休止', '-1'))
pitch.add(new Option('延续前音', '0'), 0)

export function silence() {
  stop()
  original.pause()
  playing = false
  element('play').textContent = '试听练习谱'
  notes.querySelector('.live')?.classList.remove('live')
}
original.onplay = () => {
  stop()
  playing = false
  element('play').textContent = '试听练习谱'
  notes.querySelector('.live')?.classList.remove('live')
}
window.addEventListener('pagehide', silence)

export function changed() {
  silence()
  element('result').textContent = ''
}
function refresh() {
  const slot = measure().slots[offset]!
  pitch.options[0]!.disabled = offset === 0
  pitch.value = slot?.midi === 0 ? '-1' : String(slot?.midi ?? 0)
  velocity.disabled = element('listen').disabled = !slot?.midi
  velocity.value = String(slot?.midi ? slot.velocity : 76)
  element('level').textContent = slot?.midi === 0 ? '休止' : slot ? String(slot.velocity) : '延音'
  for (const [i, button] of Array.from(notes.children).entries()) {
    const note = measure().slots[i]
    button.setAttribute('aria-pressed', String(i === offset))
    button.children[1]!.textContent = note?.midi === 0 ? '休' : note ? pitchName(note.midi) : '—'
    button.querySelector('i')!.style.width = ((note?.velocity ?? 0) / 127) * 100 + '%'
  }
}
for (let i = 0; i < 8; i++) {
  const button = document.createElement('button')
  const beat = document.createElement('small')
  beat.textContent = i % 2 ? '·' : 1 + i / 2 + ' 拍'
  button.append(beat, document.createElement('span'), document.createElement('i'))
  button.onclick = () => {
    silence()
    offset = i
    refresh()
  }
  notes.append(button)
}
function go(n: number) {
  if (!draft) return
  bar = Math.max(0, Math.min(draft.bars.length - 1, Math.round(n) || 0))
  offset = 0
  barNumber.value = String(bar + 1)
  element('prev').disabled = !bar
  element('next').disabled = bar === draft.bars.length - 1
  ;[left.value, right.value] = measure().chords
  lyric.value = measure().lyric
  refresh()
}
barNumber.onchange = () => {
  silence()
  go(barNumber.valueAsNumber - 1)
}
element('prev').onclick = () => {
  silence()
  go(bar - 1)
}
element('next').onclick = () => {
  silence()
  go(bar + 1)
}
left.onchange = right.onchange = () => {
  changed()
  measure().chords = [left.value as Chord, right.value as Chord]
}
pitch.onchange = () => {
  changed()
  measure().slots[offset] =
    pitch.value === '0'
      ? null
      : { midi: Math.max(0, Number(pitch.value)), velocity: velocity.valueAsNumber }
  refresh()
}
velocity.oninput = () => {
  changed()
  const note = measure().slots[offset]
  if (note) note.velocity = velocity.valueAsNumber
  refresh()
}
lyric.oninput = () => {
  changed()
  measure().lyric = lyric.value
}

function listen(single: boolean) {
  if (!draft) return
  if (playing) {
    silence()
    if (!single) return
  }
  silence()
  const bpm = element('tempo').valueAsNumber
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 200) {
    element('tempo').reportValidity()
    return
  }
  playing = true
  element('play').textContent = '停止试听'
  play(
    { ...draft, bpm },
    bar * 8 + (single ? offset : 0),
    (index) => {
      if (Math.floor(index / 8) !== bar) go(Math.floor(index / 8))
      notes.querySelector('.live')?.classList.remove('live')
      notes.children[index % 8]?.classList.add('live')
    },
    silence,
    single,
  ).catch(() => {
    silence()
    element('result').textContent = '无法试听，请检查浏览器的声音权限。'
  })
}
element('play').onclick = () => listen(false)
element('listen').onclick = () => listen(true)
export function edit(next?: Draft) {
  changed()
  draft = next
  if (!next) return
  element('tempo').value = String(next.bpm)
  element('summary').textContent = next.bars.length + ' 小节 · 4/4 拍'
  barNumber.max = String(next.bars.length)
  go(0)
}
