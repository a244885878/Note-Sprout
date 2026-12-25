import { createHash } from 'node:crypto'
import { beforeEach, expect, test, vi } from 'vitest'
import { originalFile } from '../../src/collection/cache'
import type { Entry } from '../../src/collection/context'
import { inspectImport } from '../../src/collection/duplicate'
import { buildSong, type Definition } from '../../src/importer/definition'
import { readMusic, sample } from '../../src/importer/read'
import { separate } from '../../src/transcribe/separate'

vi.mock('../../src/collection/cache', () => ({ originalFile: vi.fn() }))
vi.mock('../../src/transcribe/separate', () => ({
  separate: vi.fn(() => ({ bpm: 90, sections: [{ name: '练习', bars: ['C 12345432'] }] })),
}))

const signal = new AbortController().signal
const audio = (name = '小雨.wav', content = 'abc') => new File([content], name)
const key = createHash('sha256').update('abc').digest('hex')
const options = { mode: 'auto', progress: vi.fn(), store: vi.fn() } as const
function saved(fileKey?: string, title = '改过的曲名'): Entry {
  const data: Definition = {
    title,
    author: '练习',
    format: 'JSON',
    backing: true,
    sheet: { bpm: 90, sections: [{ name: '练习', bars: ['C 12345432'] }] },
  }
  return { id: 'one', fileKey, data, song: buildSong(data), revision: 2, raw: '手填歌词' }
}

beforeEach(() => vi.clearAllMocks())

test('同一音频改名也在自动分轨前命中，不读取已有音轨，不覆盖手工内容', async () => {
  const entry = saved(key)
  const file = audio('换名.mp3')
  const result = await inspectImport(file, signal, options, [entry])
  expect(result.duplicate).toBe(entry)
  expect(result.identical).toBe(true)
  expect(result.duplicate?.raw).toBe('手填歌词')
  expect(separate).not.toHaveBeenCalled()
  expect(originalFile).not.toHaveBeenCalled()
  expect(options.progress).not.toHaveBeenCalled()
  expect(options.store).not.toHaveBeenCalled()
})

test('旧库逐首核对原音并复用摘要，同大小不同内容仍可导入', async () => {
  const entry = saved()
  vi.mocked(originalFile).mockResolvedValue(audio())
  const other = await inspectImport(audio('新曲.wav', 'abd'), signal, options, [entry])
  expect(other.music?.title).toBe('新曲')
  expect(other.key).not.toBe(key)
  const repeat = await inspectImport(audio(), signal, options, [entry])
  expect(repeat.duplicate).toBe(entry)
  expect(originalFile).toHaveBeenCalledExactlyOnceWith('one')
  expect(separate).toHaveBeenCalledTimes(1)
})

test('仅同名先提示；确认版本才开始识别，不能用此入口绕过同文件检查', async () => {
  const entry = saved(key, '《小 雨》')
  const other = audio('小雨.wav', 'xyz')
  expect(await inspectImport(other, signal, options, [entry])).toMatchObject({
    duplicate: entry,
    identical: false,
  })
  expect((await inspectImport(audio(), signal, options, [entry], undefined, true)).identical).toBe(
    true,
  )
  expect(separate).not.toHaveBeenCalled()
  const next = await inspectImport(other, signal, options, [entry], undefined, true)
  expect(next.music?.title).toBe('小雨 · 新谱')
  expect(separate).toHaveBeenCalledTimes(1)
})

test('明确重新识别和删除后导入保留合法入口，摘要只依赖原文件', async () => {
  const entry = saved(key)
  const copy = await inspectImport(audio(), signal, options, [entry], entry)
  expect(copy.key).toBe(key)
  expect(copy.music?.title).toBe('改过的曲名 · 新谱')
  const again = await inspectImport(audio(), signal, options, [])
  expect(again.key).toBe(key)
  expect(again.music?.title).toBe('小雨')
  expect(separate).toHaveBeenCalledTimes(2)
})

test('取消读取或超过大小上限时不启动分轨', async () => {
  const controller = new AbortController()
  const pending = inspectImport(audio(), controller.signal, options, [])
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  const large = audio()
  Object.defineProperty(large, 'size', { value: 64 * 1024 * 1024 + 1 })
  await expect(inspectImport(large, signal, options, [])).rejects.toThrow('64 MB')
  expect(separate).not.toHaveBeenCalled()
})

test('旧版音芽曲谱保留原始谱面，另改曲名后也能匹配', async () => {
  const file = new File([decodeURIComponent(sample.split(',')[1]!)], '练习.json')
  const data = { ...(await readMusic(file, signal)), title: '旧名字' }
  const entry = { ...saved(), data, song: buildSong(data) }
  const result = await inspectImport(file, signal, options, [entry])
  expect(result.duplicate).toBe(entry)
  expect(originalFile).not.toHaveBeenCalled()
})
