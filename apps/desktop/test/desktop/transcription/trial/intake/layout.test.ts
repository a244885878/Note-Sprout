import { expect, it } from 'vitest'
import { prepare } from '../../../../../electron/renderer/transcription/trial/score'
import { buildSong } from '../../../../../src/importer/files/definition'
import { pair } from '../../engine/fixture'
import { analysisVersion } from '../../../../../src/transcribe/pipeline/version'

function input() {
  const recording = pair(2000, [
    { at: 140, end: 560, key: 59 },
    { at: 720, end: 1410, key: 62 },
  ])
  const samples = new DataView(new ArrayBuffer(176400))
  const silence = () => new Float32Array(16000)
  return {
    recording,
    samples,
    stems: { voice: silence(), rhythm: silence(), harmony: silence(), bass: silence() },
  }
}

it('旧声部无法生成草稿时从定稿直接生成小节、力度与演奏轨', () => {
  const { layout, notes, curves } = prepare(input())
  expect(layout).toMatchObject({ bpm: 100, vocalAnalysis: analysisVersion })
  const definition = {
    title: '验收',
    author: '测试',
    format: 'JSON' as const,
    backing: true,
    sheet: { ...layout, phrasing: notes, expression: curves },
  }
  const song = buildSong(definition)
  expect(song.solo.demo?.map((n) => n.midi)).toEqual([59, 62])
  expect(layout!.sections[0]!.bars[0]!.pitches).toContain(62)
  expect(layout).not.toHaveProperty('voice')
  expect(layout).not.toHaveProperty('harmony')
  expect(layout).not.toHaveProperty('expression')
  expect(layout).not.toHaveProperty('phrasing')
  expect(prepare({ ...input(), stems: undefined }).layout).toBeUndefined()
})

it('拒绝不配套或损坏的声部，不误标完整定谱', () => {
  const source = input()
  source.stems.bass[0] = Number.NaN
  expect(() => prepare(source)).toThrow()
  const b = input()
  b.stems.rhythm = new Float32Array(110)
  expect(() => prepare(b)).toThrow()
})
