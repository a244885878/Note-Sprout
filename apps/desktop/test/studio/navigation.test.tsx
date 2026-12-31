import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { eighth, notes, totalSlots } from '../../src/piano/demo/demo'
import { lyricClock } from '../../src/lyrics/timing/timeline'
import { sprout } from '../../src/library/catalog/catalog'
import { idle, position, type Session } from '../../src/piano/session/session'
import MusicStand from '../../src/score/stand/MusicStand'
import type { Controls } from '../../src/score/stand/SongControls'

function sheet(
  session: Session,
  compact = false,
  overrides: Partial<Controls> = {},
  legacyVoice = false,
) {
  const controls: Controls = {
    speed: 1,
    openLibrary: () => {},
    restart: () => {},
    toggle: () => {},
    togglePause: () => {},
    changeSpeed: () => {},
    ...overrides,
  }
  return renderToStaticMarkup(
    <MusicStand
      selection={{
        song: legacyVoice ? { ...sprout, backing: true, legacyVoice } : sprout,
        score: sprout.solo,
        arrangement: 'solo',
        choose: () => {},
        bandEnabled: true,
        changeBand: () => {},
        clock: lyricClock(),
      }}
      session={session}
      compact={compact}
      controls={controls}
      browse={() => {}}
      hints
    />,
  )
}

test('沉浸偏好不隐藏选曲区，三种演奏开始后均可单独退出', () => {
  const immersion = {
    stand: { current: null },
    enabled: true,
    active: false,
    enter: () => {},
    change: () => {},
    exit: () => {},
  }
  const normal = sheet(idle, false, { immersion })
  expect(normal).toContain('id="immersive"')
  expect(normal).toContain('aria-label="谱面翻页"')
  expect(normal).not.toContain('class="piece" inert')
  expect(normal).not.toContain('退出沉浸模式')
  expect(normal).not.toContain('class="playing-title"')
  const playing = { immersion: { ...immersion, active: true } }
  const demo = sheet({ mode: 'demo', index: 1, countIn: 0, paused: true }, false, playing)
  const practice = sheet({ mode: 'practice', index: 0 }, true, playing)
  const perform = sheet({ mode: 'perform', index: 0, countIn: 4 }, true, playing)
  for (const page of [demo, practice, perform]) {
    expect(page).toContain('class="piece" inert')
    expect(page).toMatch(/class="playing-title"[^>]*>窗台上的芽<\/span>/)
    expect(page).toContain('class="measure-position"')
    expect(page).not.toContain('aria-label="谱面翻页"')
    expect(page).toContain('aria-label="退出沉浸模式"')
    expect(page).toContain('aria-keyshortcuts="Escape"')
  }
  expect(demo).toContain('aria-label="继续示范"')
  expect(practice).toContain('aria-label="结束练习"')
  expect(practice).not.toContain('aria-label="暂停演奏"')
  expect(perform).toContain('class="ready-beat"')
  expect(perform).toContain('aria-label="暂停演奏"')
})

test.each([false, true])('示范播完后返回首页，不残留末音和起点，紧凑布局 %s', (compact) => {
  const total = compact ? 4 : 2
  const last = notes.at(-1)!
  const seconds = (totalSlots - last.start) * eighth
  const before = sheet(position('demo', seconds - 0.01, last.start), compact)
  expect(before).toContain(`${total} / ${total} 页`)
  expect(before).toContain('class="current-note"')
  expect(before).not.toContain('aria-label="回到开头"')
  const after = sheet(position('demo', seconds, last.start), compact)
  expect(after).toContain('示范结束')
  expect(after).toContain(`1 / ${total} 页`)
  expect(after).not.toContain('class="current-note"')
  expect(after).not.toContain('cursor-sprout')
  expect(after).not.toContain('aria-label="回到开头"')
})

test('选中任何起点都可还原，演奏期间隐藏操作，练习和演奏结束可回看末页', () => {
  expect(sheet(idle)).not.toContain('aria-label="回到开头"')
  expect(sheet(idle)).toContain('暂未上传歌词')
  for (const index of [0, 2, notes.length - 1]) {
    expect(sheet({ mode: 'idle', index })).toContain('aria-label="回到开头"')
    expect(sheet({ mode: 'practice', index })).not.toContain('aria-label="回到开头"')
    expect(sheet({ mode: 'perform', index, countIn: 4 })).not.toContain('aria-label="回到开头"')
  }
  for (const finished of ['practice', 'perform'] as const) {
    const result = sheet({ mode: 'complete', finished })
    expect(result).toContain('2 / 2 页')
    expect(result).toContain('aria-label="回到开头"')
  }
})

test('切歌等待伴奏时三个入口显示加载，只有读取失败才禁用', () => {
  const pending = sheet(idle, false, { unavailable: true, preparing: true })
  const failed = sheet(idle, false, { unavailable: true, backingError: true })
  const ready = sheet(idle)
  expect(pending).toContain('正在准备演奏')
  expect(failed).toContain('伴奏读取失败')
  for (const name of ['播放示范', '跟谱练习', '正式演奏']) {
    const button = new RegExp(`<button [^>]*aria-label="${name}"[^>]*>`)
    const loading = pending.match(button)?.[0]
    const error = failed.match(button)?.[0]
    const available = ready.match(button)?.[0]
    expect(loading).toContain('ant-btn-loading')
    expect(loading).toContain('aria-busy="true"')
    expect(loading).not.toContain(' disabled=')
    expect(error).toContain(' disabled=')
    expect(error).not.toContain('ant-btn-loading')
    expect(available).toBeDefined()
    expect(available).not.toMatch(/ant-btn-loading|aria-busy="true"| disabled=/)
  }
})

test('仅在还原旧谱期间锁住选点和翻页，普通伴奏加载或旧谱还原结束后可浏览', () => {
  const next = /<button [^>]*aria-label="下一页"[^>]*>/
  for (const preparing of [false, true]) {
    const pending = sheet(idle, false, { unavailable: true, preparing }, true)
    expect(pending.match(next)?.[0]).toContain(' disabled=')
    expect(pending).not.toContain('class="note-hit"')
  }
  for (const available of [
    sheet(idle, false, { unavailable: true, preparing: true }),
    sheet(idle, false, {}, true),
    sheet(idle, false, { unavailable: true, backingError: true }, true),
  ]) {
    expect(available.match(next)?.[0]).not.toContain(' disabled=')
    expect(available).toContain('class="note-hit"')
  }
})

test('半速下调速按钮、选音说明和谱面提示一致，预备时可暂停、继续或结束', () => {
  const preview = sheet({ mode: 'idle', index: 2 }, false, { speed: 0.5 })
  expect(preview).toContain('47 BPM')
  expect(preview).toContain('速度 0.5 倍')
  expect(preview).toMatch(/data-touch="自然弹">.*自然弹<\/span> 约 1\.3 秒/)
  expect(preview).toContain('G4，自然弹，约 1.3 秒')
  const preset = { mode: 'perform', index: 0, countIn: 3 } as const
  expect(sheet(preset)).toContain('aria-label="暂停演奏"')
  const paused = sheet({ ...preset, paused: true })
  expect(paused).toContain('aria-label="继续演奏"')
  expect(paused).toContain('aria-label="结束演奏"')
  expect(paused).toContain('演奏已暂停')
  expect(paused).toContain('class="count-in"')
  expect(paused).not.toContain('回到开头')
  expect(sheet({ ...preset, countIn: 0 })).not.toContain('class="count-in"')
})

test('从选择起点到结束，各状态都只在曲目信息与五线谱之间展示一次提示', () => {
  const states: Session[] = [
    idle,
    { mode: 'idle', index: 1 },
    { mode: 'practice', index: 1, mistake: 60 },
    { mode: 'perform', index: 2, countIn: 3 },
    { mode: 'demo', index: 2, countIn: 0, paused: true },
    { mode: 'complete', finished: 'demo' },
  ]
  for (const state of states) {
    const view = sheet(state)
    expect(view.match(/class="cue"/g)).toHaveLength(1)
    expect(view).toMatch(/id="piece-name".*class="cue".*class="notation"/s)
  }
})
