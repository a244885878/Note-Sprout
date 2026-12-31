import assert from 'node:assert/strict'

// 每个小节均可作为入口，检查弱起、整段留白和各声部排序。
// 每种段落的第一处及曲尾在真实打包模块内分轨渲染，不保存 PCM。
export async function verifySinging(song, modules, load, measured = false) {
  if (!song.vocal || !song.harmony?.length) return
  const { support, passage, sections, laneOf, lanes } = await modules.ssrLoadModule(
    '/electron/renderer/singing/arrangement/arrange.ts',
  )
  const { isPreview } = load('./preview/previewRequest.js')
  const { render } = load('./preview/render.js')
  const { sourceParts } = await modules.ssrLoadModule(
    '/electron/renderer/singing/arrangement/attach.ts',
  )
  const recorded = sourceParts(song.vocal)
  if (measured) assert.ok(recorded, '打包演奏路径没有采用保存的分轨编配')
  const track = support(song)
  if (recorded) {
    const { voicings } = await modules.ssrLoadModule('/src/library/score/arrangement.ts')
    checkSource(song.vocal, track, recorded, voicings)
  }
  const totals = {
    hand: song.vocal.notes.filter((n) => !n.rest).length,
    chord: 0,
    bass: 0,
    beat: 0,
  }
  const probes = new Set([song.harmony.length - 1])
  const seen = new Set()
  for (const { value: i } of sections(song.harmony)) {
    const h = song.harmony[i]
    const type = h.section.startsWith('前奏') ? 'opening' : h.chorus ? 'chorus' : 'plain'
    if (!seen.has(type)) {
      probes.add(i)
      seen.add(type)
    }
  }
  let rests = 0,
    reads = 0
  for (const [bar, h] of song.harmony.entries()) {
    const here = track.slice(bar * 8, (bar + 1) * 8)
    if (song.vocal.measures[bar].every((n) => n.rest)) {
      assert.equal(here.flat().length, 0)
      rests++
    } else if (!recorded) {
      const first = here[h.beatOffset ?? 0]
      assert.ok(['kick', 'chord', 'bass'].every((part) => first.some((hit) => hit.part === part)))
    }
    for (const hit of here.flat()) totals[laneOf(hit)]++
    const { frames, groups, offset } = passage(song, track, bar)
    for (const lane of lanes) {
      const notes = groups[lane]
      if (!notes.length) continue
      assert.ok(isPreview({ frames, notes }), '声部事件不符合试听限制')
      if (!probes.has(bar)) continue
      const pcm = render({ frames, notes })
      assert.equal(pcm.length, frames * 2)
      assert.ok(pcm.every((n) => Number.isFinite(n) && Math.abs(n) <= 1))
      if (notes.some((n) => Math.round(n.at * 48000) >= offset)) {
        assert.ok(
          pcm.subarray(offset * 2).some((n) => Math.abs(n) > 0.00001),
          '预期声部没有出声',
        )
        reads++
      }
    }
  }
  console.log(
    '弹唱小节、休止小节、实测片段声部数、各轨事件',
    song.harmony.length,
    rests,
    reads,
    totals,
  )
}

// 实录可能整段没有鼓或贝斯。逐个核对分轨中实际存在的起音、音高和电平，
// 原有自动伴奏和手工谱仍按固定强拍验收。
function checkSource(vocal, track, parts, voicings) {
  const step = vocal.eighth * 1000
  const expected = []
  const actual = []
  const silent = vocal.measures.map((row) => row.every((n) => n.rest))
  function push(part, at, midi, value) {
    if (!value || at >= step * track.length || silent[Math.floor(at / (step * 8) + 1e-8)]) return
    expected.push([at, part, midi, value])
  }
  for (const [at, k, s, h] of parts.beat) {
    push('kick', at, 0, k)
    push('snare', at, 0, s)
    push('hat', at, 0, h)
  }
  for (const [at, , key, v] of parts.bass)
    push('bass', at, key, key < 32 ? Math.min(100, v * 1.08) : v)
  for (const [at, , name, v] of parts.chord)
    voicings[name].slice(1).forEach((key, i) => push('chord', at + 9 * i, key, v))
  for (const [slot, hits] of track.entries()) {
    for (const hit of hits) {
      assert.ok(hit.slots > 0 && hit.level > 0 && hit.level <= 1)
      const at = slot * step + hit.delay * 1000
      assert.ok(at + hit.slots * step <= vocal.totalSlots * step + 1e-6)
      actual.push([Math.round(at), hit.part, hit.midi, Math.round(hit.level * 1e6) / 1e4])
    }
  }
  const byTime = (a, b) => a[0] - b[0] || a[1].localeCompare(b[1])
  expected.sort(byTime)
  actual.sort(byTime)
  assert.equal(actual.length, expected.length)
  for (const [i, [at, part, midi, v]] of expected.entries()) {
    const entry = actual[i]
    assert.ok(
      entry[0] === at && entry[1] === part && entry[2] === midi && Math.abs(entry[3] - v) < 1e-5,
      '弹唱起音与分轨记录不一致',
    )
  }
  const hand = vocal.notes.filter((n) => !n.rest)
  assert.equal(hand.filter((n) => n.tied).length, 0)
  const times = new Map(hand.map((n) => [Math.round(n.start * step), n.key.midi]))
  for (const [, ms, key] of parts.hand) assert.equal(times.get(ms), key, '弹唱手位与实测起音不一致')
}
