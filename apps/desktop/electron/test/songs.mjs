import assert from 'node:assert/strict'
import { File } from 'node:buffer'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { statSync, readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { verifyContour, verifyDecay, verifyHandover } from './phrase/contour.mjs'
import { verifyIntonation } from './phrase/intonation.mjs'
import { verifySpectrum } from './native/quality.mjs'
import { verifyPlucked } from './native/plucked.mjs'
import { verifySinging } from './singing/accompaniment.mjs'
import { continuous } from './compare/continuous.mjs'
import { version } from '../version.mjs'
import { file as timing, backing as silentTrack } from './phrase/timing.mjs'

// 直接加载已打包的 Node-API 模块。全程不启动 Electron，不打开音频设备。
const app = process.platform === 'darwin' ? '音芽.app/Contents/Resources/app' : '音芽/resources/app'
const load = createRequire(new URL('../dist/' + app + '/main.js', import.meta.url))
const profiles = [
  'original',
  'tune',
  'decay',
  'sustain',
  'pedal25',
  'pedal50',
  'pedal75',
  'resonance',
]
const rate = 48000
const frame = (seconds) => Math.round(seconds * rate)

function measure(openAudio, events, backing, name, band) {
  const start = performance.now()
  const audio = openAudio('offline', undefined, band && new Set([band.tone]))
  try {
    const seconds = backing.byteLength / 4 / 22050
    assert.ok(audio.setPiano(name) && audio.pcm(backing), '未能加载钢琴或伴奏')
    assert.ok(audio.command(band?.backing ?? { type: 'backing', at: 0, from: 0, until: seconds }))
    const end = Math.max(
      seconds,
      events.reduce((n, e) => Math.max(n, e.at + e.duration), 0),
    )
    // 最长踏板尾音与共鸣都应在此之前结束。保留最后一段静音用来检验残留。
    const total = frame(end + 4)
    let queued = 0,
      played = 0,
      position = 0,
      limited = 0,
      peak = 0,
      sum = 0
    let status
    const scratch = new Float32Array(4096)
    while (position < total) {
      while (queued < events.length && frame(events[queued].at) <= position + 3 * rate) {
        const note = { ...events[queued], id: ++queued, manual: false }
        assert.ok(audio.command({ type: 'strike', note }), '无法预排第 ' + queued + ' 个事件')
      }
      // 拆在每一个起音帧的前、后两个边界，检测提前、延迟、重复和漏音。
      const next = played < events.length ? frame(events[played].at) : total
      assert.ok(next >= position, '事件未按时间排序')
      const until = next === position ? position + 1 : Math.min(next, position + 2048)
      const target = scratch.subarray(0, 2 * (until - position))
      const pcm = audio.render(until - position, target)
      assert.ok(pcm === target, '请先重新构建应用')
      while (played < events.length && frame(events[played].at) < until) played++
      status = audio.poll()
      assert.equal(status.frames, until, '原生时钟与输出长度不符')
      assert.equal(status.started, played, '起音计数与目标帧不符')
      assert.equal(status.backingFrames, Math.min(until, frame(seconds)), '伴奏与主奏时钟不符')
      assert.equal(status.dropped, 0, '存在丢弃声部')
      for (let i = 0; i < pcm.length; i++) {
        const x = Math.abs(pcm[i])
        if (!(x < 1)) throw new Error('出现非法电平或满幅削波')
        if (x > 0.93) limited++
        if (x > peak) peak = x
        if (position >= total - rate / 4 && x !== 0) throw new Error('曲尾仍有余音')
        if (2 * position + i < 2 * frame(end)) sum += x * x
      }
      position = until
    }
    assert.equal(played, events.length)
    assert.equal(status.voices, 0)
    assert.ok(peak > 0 && peak === status.peak)
    return {
      版本: band?.label ?? name,
      起音: status.started,
      伴奏帧: status.backingFrames,
      峰值: peak.toFixed(4),
      均方根分贝: (10 * Math.log10(sum / (2 * frame(end)))).toFixed(2),
      超过限幅阈值的采样: limited,
      毫秒: Math.round(performance.now() - start),
    }
  } finally {
    audio.close()
  }
}

function read(path, limit) {
  const stat = statSync(path)
  if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error('文件为空或过大')
  return readFileSync(path)
}

// 复用播放示范的音色选择、实际伴奏时间线与逐音参数。只给离线环境补一个空媒体上下文，
// 一旦误入网页媒体播放路径就会失败。每个音色单独加载，输出仅含整曲统计。
async function verifyBand(modules, openAudio, song, pcm, fixture) {
  const { createNative } = await modules.ssrLoadModule('/electron/renderer/playback/audio.ts')
  const { toneLabels } = await modules.ssrLoadModule('/src/piano/tones/timbres.ts')
  const { sustainedTones } = await modules.ssrLoadModule('/electron/host/bridge.ts')
  const { demo, eighth, instrumental, picking } = song.solo
  assert.ok(demo?.length && !instrumental && !picking, '请使用带人声主旋律的示范曲谱')
  // 仅内置的时序练习补上测试用的表情，用户输入原样交给播放逻辑。
  const track = fixture
    ? demo.map((n) => ({
        ...n,
        expression: { step: 0.01, levels: [1, 1, 1], cents: [0, 0, 0], backingDb: -20 },
      }))
    : demo
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const previous = globalThis.AudioContext
  try {
    globalThis.AudioContext = class {}
    const results = []
    for (const [tone, label] of Object.entries(toneLabels)) {
      const commands = []
      const engine = createNative({ send: (c) => commands.push(c), time: () => 0, load() {} }, tone)
      engine.beginTake()
      const player = { paused: true, pause() {} }
      engine.nativeBand(player, eighth, view, true).schedule(0, 0, eighth)
      const backing = commands.find((c) => c.type === 'backing')
      assert.ok(
        backing?.vocalDemo &&
          backing.at === 0 &&
          backing.from === 0 &&
          backing.until === pcm.length / 88200,
      )
      const playback = engine.prepareDemo(track, 1)
      assert.equal(playback.length, track.length)
      for (const [i, n] of playback.entries()) engine.playDemo(playback, i, n.start)
      const events = commands.filter((c) => c.type === 'strike').map((c) => c.note)
      assert.equal(events.length, track.length)
      for (const [i, note] of events.entries()) {
        const src = track[i],
          prev = track[i - 1]
        assert.equal(frame(note.at), frame(playback[i].start))
        assert.equal(frame(note.duration), frame(playback[i].seconds))
        assert.ok(note.duration >= src.seconds * 0.56 - 1e-6)
        // 逐帧核对两侧共用的交界。休止、无表情、首尾以及同键都不能平移。
        const shift = frame(note.at) - frame(src.start)
        if (shift) {
          assert.ok(prev?.expression?.brightness && src.expression?.brightness)
          assert.notEqual(prev.midi, src.midi)
          assert.equal(frame(prev.start + prev.seconds), frame(src.start))
          assert.ok(
            Math.abs(shift) <= frame(Math.min(0.045, 0.22 * prev.seconds, 0.22 * src.seconds)),
          )
        }
        if (prev) {
          const last = events[i - 1]
          assert.equal(
            frame(note.at) - frame(last.at + last.duration),
            frame(src.start) - frame(prev.start + prev.seconds),
          )
        }
        if (i === events.length - 1)
          assert.equal(frame(note.at + note.duration), frame(src.start + src.seconds))
        assert.equal(note.midi, track[i].midi)
        assert.equal(playback[i].velocity, track[i].velocity)
        if (track[i].expression?.backingDb !== undefined) {
          assert.ok(note.leadRms > 0 && note.leadRms <= 0.18, label + ' 主奏电平异常')
          assert.ok(
            sustainedTones.has(tone) ? note.line && !note.contour : note.contour && !note.line,
            label + ' 主奏包络缺失',
          )
        }
      }
      results.push(measure(openAudio, events, pcm, 'original', { tone, label, backing }))
    }
    console.table(results)
  } finally {
    if (previous === undefined) delete globalThis.AudioContext
    else globalThis.AudioContext = previous
  }
}

async function verify(paths, band) {
  assert.ok(paths.length % 2 === 0, '请成对传入本机 JSON 曲谱和去人声 WAV')
  assert.equal(load('./package.json').version, version, '请先重新构建应用')
  verifyPlucked(load)
  const { openAudio } = load('./audio.js')
  verifyIntonation(openAudio)
  verifyContour(openAudio)
  verifyHandover(openAudio)
  verifyDecay(openAudio)
  // 复用曲库和对照界面的 TypeScript 读谱逻辑，无监听端口、开发页面或文件监听。
  const modules = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    mode: 'desktop',
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent',
  })
  try {
    if (band) {
      const { toneLabels } = await modules.ssrLoadModule('/src/piano/tones/timbres.ts')
      verifySpectrum(load, toneLabels)
    }
    const { readPair } = await modules.ssrLoadModule('/electron/renderer/import/import.ts')
    const { plan } = await modules.ssrLoadModule('/electron/renderer/compare/listening/plan.ts')
    const { phrasePlan, interpret } = await modules.ssrLoadModule(
      '/electron/renderer/playback/performance.ts',
    )
    for (let i = 0; i < (paths.length || 2); i += 2) {
      const id = i / 2 + 1
      console.log(paths.length ? '本机整曲对照' : '内置时序测试', id, version)
      const score = paths.length ? read(paths[i], 4 * 1024 * 1024) : timing.buffer
      const file = new File([score], '本机对照.json')
      const bytes = paths.length ? read(paths[i + 1], 44 + 360 * 22050 * 4) : silentTrack().buffer
      const wav = new File([bytes], '本机伴奏.wav')
      const start = performance.now()
      const { preview: song, data } = await readPair(file, wav, new AbortController().signal)
      if (band) {
        await verifyBand(modules, openAudio, song, bytes.subarray(44), !paths.length)
        continue
      }
      const { events, indexes } = plan(song, 0, 360)
      const expected = song.solo.demo ?? song.solo.notes.filter((n) => !n.rest)
      assert.equal(events.length, expected.length, '存在未覆盖的主奏事件或超出六分钟')
      console.log('读入与排谱毫秒', Math.round(performance.now() - start))
      const results = profiles.map((name) => measure(openAudio, events, bytes.subarray(44), name))
      if (song.solo.demo && !song.solo.instrumental && !song.solo.picking) {
        const addon = load('./audio.node')
        const started = performance.now()
        const shaped = await phrasePlan(song, async (beat, line) => addon.phrasing(beat, line))
        const alternative = interpret(shaped, events, indexes)
        const elapsed = performance.now() - started
        let changed = 0
        for (const [j, event] of alternative.entries()) {
          const ref = events[j]
          assert.deepEqual({ ...event, velocity: ref.velocity }, ref, '力度对照改变了其他字段')
          if (event.velocity !== ref.velocity) changed++
          assert.ok(Math.abs(26 * Math.log10(event.velocity / ref.velocity)) <= 1.451)
        }
        console.log(
          '乐句数、力度变化数和排谱毫秒',
          shaped.plan.at(-4) + 1,
          changed,
          elapsed.toFixed(2),
        )
        results.push({
          ...measure(openAudio, alternative, bytes.subarray(44), 'original'),
          版本: 'dynamics',
        })
        const connected = interpret({ ...shaped, mode: 'articulation' }, events, indexes)
        assert.equal(connected.length, events.length)
        let lifted = 0,
          joined = 0
        for (const [j, event] of connected.entries()) {
          const ref = events[j],
            next = events[j + 1]
          assert.deepEqual({ ...event, duration: ref.duration }, ref, '连奏对照改变了其他字段')
          assert.ok(
            event.duration >= 0.02999 &&
              event.duration - ref.duration <= 0.072001 &&
              event.duration - ref.duration >= -0.032001,
          )
          if (event.duration < ref.duration) lifted++
          if (event.duration > ref.duration) joined++
          if (next) {
            const gap = next.at - event.at - event.duration
            assert.ok(gap >= -0.018001 && (event.midi !== next.midi || gap >= -0.000001))
            if (next.at - ref.at - ref.duration > 0.09) assert.ok(event.duration <= ref.duration)
          }
        }
        console.log('乐句提前松键与延后松键', lifted, joined)
        results.push({
          ...measure(openAudio, connected, bytes.subarray(44), 'original'),
          版本: 'articulation',
        })
        const complete = await phrasePlan(
          song,
          async (beat, line) => addon.phrasing(beat, line),
          'ensemble',
        )
        const combined = interpret(complete, events, indexes)
        assert.equal(combined.length, events.length)
        for (const [j, event] of combined.entries()) {
          const ref = events[j]
          const plain = { ...event, duration: ref.duration, velocity: ref.velocity }
          delete plain.tail
          assert.deepEqual(plain, ref)
          const db = 26 * Math.log10(event.velocity / ref.velocity)
          assert.ok(db >= -1.651 && db <= 1.551)
          assert.equal(event.duration, connected[j].duration)
        }
        const last = song.solo.demo.at(-1)
        continuous(
          load,
          combined,
          frame(Math.max((bytes.length - 44) / 88200, last.start + last.seconds + 0.75)),
        )
        console.log('乐句综合踏板数', combined.filter((e) => e.tail).length)
        results.push({
          ...measure(openAudio, combined, bytes.subarray(44), 'original'),
          版本: 'ensemble',
        })
        if (song.harmony?.length) {
          const applied = await phrasePlan(
            song,
            async (beat, line) => addon.phrasing(beat, line),
            'phrasePedal',
          )
          const pedalled = interpret(applied, events, indexes)
          assert.equal(pedalled.length, events.length)
          const chords = song.harmony.flatMap((h) => h.chords)
          let changes = 0,
            longest = 0
          for (const part of [pedalled, combined])
            for (const [j, event] of part.entries()) {
              const ref = events[j]
              const { ...plain } = event
              delete plain.tail
              if (part === pedalled) assert.deepEqual(plain, ref, '踏板改变了原谱触键')
              if (!event.tail) continue
              if (part === pedalled) {
                changes++
                longest = Math.max(longest, event.tail)
              }
              assert.ok(event.tail >= 0.14 && event.tail <= 0.48)
              const halfBar = song.solo.eighth * 4
              const stop = event.at + event.duration
              const first = Math.floor((stop - 1e-6) / halfBar)
              const last = Math.floor((stop + event.tail) / halfBar)
              for (let h = first; h <= last; h++)
                assert.equal(chords[first], chords[h], '踏板跨越和弦切换')
              for (const next of part.slice(j + 1, j + 4)) {
                if (next.at >= stop + event.tail) break
                assert.ok(Math.abs(next.midi - event.midi) >= 3, '踏板盖过同键或邻音')
              }
            }
          console.log('乐句踏板数和最长毫秒', changes, Math.round(longest * 1000))
          results.push({
            ...measure(openAudio, pedalled, bytes.subarray(44), 'original'),
            版本: 'phrasePedal',
          })
          const flags = new Set(
            events.map(
              (e) => song.harmony[Math.floor((e.at + 1e-6) / (song.solo.eighth * 8))]?.chorus,
            ),
          )
          if (flags.has(true) && flags.has(false)) {
            const arranged = await phrasePlan(
              song,
              async (beat, line) => addon.phrasing(beat, line),
              'sections',
            )
            const section = interpret(arranged, events, indexes)
            let stronger = 0,
              lighter = 0
            for (const [j, event] of section.entries()) {
              const original = events[j]
              assert.deepEqual({ ...event, velocity: original.velocity }, original)
              const delta = 26 * Math.log10(event.velocity / original.velocity)
              assert.ok(delta >= -1.051 && delta <= 1.151)
              if (delta > 0) stronger++
              if (delta < 0) lighter++
            }
            console.log(
              '乐句转段、增减力度音数',
              arranged.sections.positions.length,
              stronger,
              lighter,
            )
            results.push({
              ...measure(openAudio, section, bytes.subarray(44), 'original'),
              版本: 'sections',
            })
          }
        }
      }
      await verifySinging(song, modules, load, data.sheet?.accompanimentVersion === 1)
      console.table(results)
    }
    console.log(
      '通过整曲时序与电平检查。测试进程峰值内存 MiB',
      Math.ceil(process.resourceUsage().maxRSS / 1024),
    )
  } finally {
    await modules.close()
  }
}

try {
  const band = process.argv[2] === '--band'
  await verify(process.argv.slice(band ? 3 : 2), band)
} catch (error) {
  // 私人资料路径和文件内容不进入测试日志。
  const message =
    error.code === 'MODULE_NOT_FOUND'
      ? '请先运行 pnpm build:desktop'
      : error.code && error.code !== 'ERR_ASSERTION'
        ? '无法读取本机输入'
        : error.message
  console.error('整曲检查失败', message)
  process.exitCode = 1
}
