import assert from 'node:assert/strict'

// 每个小节均可作为入口，检查弱起、整段留白和各声部排序。
// 每种段落的第一处及曲尾在真实打包模块内分轨渲染，不保存 PCM。
export async function verifySinging(song, modules, load) {
  if (!song.vocal || !song.harmony?.length) return
  const { support, passage, sections, laneOf, lanes } = await modules.ssrLoadModule(
    '/electron/renderer/singing/arrange.ts',
  )
  const { isPreview } = load('./previewRequest.js')
  const { render } = load('./render.js')
  const track = support(song)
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
    } else {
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
