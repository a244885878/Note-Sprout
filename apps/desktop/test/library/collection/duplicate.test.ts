import { createHash } from 'node:crypto'
import { beforeEach, expect, test, vi } from 'vitest'
import { originalFile } from '../../../src/collection/store/cache'
import type { Entry } from '../../../src/collection/store/context'
import { inspectImport } from '../../../src/collection/import/duplicate'
import { buildSong, type Definition } from '../../../src/importer/files/definition'
import { duplicateOf, importKey } from '../../../src/importer/files/fileKey'
import { readMusic, sample } from '../../../src/importer/files/read'
import { separate } from '../../../src/transcribe/pipeline/separate'

vi.mock('../../../src/collection/store/cache', () => ({ originalFile: vi.fn() }))
vi.mock('../../../src/transcribe/pipeline/separate', () => ({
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
  expect(result.suggestedTitle).toBeUndefined()
  expect(result.duplicate?.raw).toBe('手填歌词')
  expect(separate).not.toHaveBeenCalled()
  expect(originalFile).not.toHaveBeenCalled()
  expect(options.progress).not.toHaveBeenCalled()
  expect(options.store).not.toHaveBeenCalled()
})

test('旧曲名仅为音轨编号时可建议更名，不改原数据，不分轨或覆盖同名曲', async () => {
  const entry = saved(key, 'track 07')
  const file = audio('练习-窗边.mp3')
  const result = await inspectImport(file, signal, options, [entry])
  expect(result).toMatchObject({ duplicate: entry, suggestedTitle: '窗边' })
  expect(entry.data!.title).toBe('track 07')
  const taken = await inspectImport(file, signal, options, [entry, saved('other', '《窗 边》')])
  expect(taken.duplicate).toBe(entry)
  expect(taken.suggestedTitle).toBe('窗边')
  for (const name of ['07.mp3', 'Track 12.mp3', '练习-Track 03.wav', '练习-《》.mp3']) {
    expect(
      (await inspectImport(audio(name), signal, options, [entry])).suggestedTitle,
    ).toBeUndefined()
  }
  expect(separate).not.toHaveBeenCalled()
  expect(originalFile).not.toHaveBeenCalled()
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

test('同一原音有多份复核结果时只为唯一的音轨编号建议更名，不受记录顺序影响', async () => {
  const first = saved(key, 'Track 07')
  const copy = { ...saved(key, '手动复核过的谱'), id: 'copy' }
  const file = audio('练习-窗边.mp3')
  for (const entries of [
    [copy, first],
    [first, copy],
  ]) {
    const result = await inspectImport(file, signal, options, entries)
    expect(result.duplicate).toBe(first)
    expect(result.suggestedTitle).toBe('窗边')
  }
  const another = { ...saved(key, 'Track 08'), id: 'another' }
  const uncertain = await inspectImport(file, signal, options, [copy, another, first])
  expect(uncertain.suggestedTitle).toBeUndefined()
  expect(uncertain.duplicate).toBe(copy)
  expect(originalFile).not.toHaveBeenCalled()
  expect(separate).not.toHaveBeenCalled()
})

test.each([key, undefined])('未存摘要的旧编号和复核谱共存时仍能安全更名 · %s', async (digest) => {
  vi.mocked(originalFile).mockResolvedValue(audio())
  const old = saved(undefined, 'Track 07')
  const revised = { ...saved(digest, '手动复核过的谱'), id: 'revised' }
  const other = { ...saved(undefined, '另一首练习'), id: 'other' }
  for (const rows of [
    [revised, old, other],
    [old, revised, other],
  ]) {
    const result = await inspectImport(audio('练习-窗边.mp3'), signal, options, rows)
    expect(result.duplicate).toBe(old)
    expect(result.suggestedTitle).toBe('窗边')
  }
  expect(originalFile).not.toHaveBeenCalledWith('other')
  expect(separate).not.toHaveBeenCalled()
})

test.each(['小雨', '《小 雨》'])('同名同大小但字节不同，保留曲名并正常识别 · %s', async (title) => {
  const entry = saved(key, title)
  const f = audio('小雨.wav', 'abd')
  const next = await inspectImport(f, signal, options, [entry])
  expect(next.duplicate).toBeUndefined()
  expect(next.music?.title).toBe('小雨')
  expect(next.key).toBe(createHash('sha256').update('abd').digest('hex'))
  expect(entry.raw).toBe('手填歌词')
  expect(separate).toHaveBeenCalledTimes(1)
  expect(originalFile).not.toHaveBeenCalled()
})

test('曲名与内置指弹谱完全相同的音频也能直接识别', async () => {
  const entry = { ...saved(undefined, '小雨'), data: undefined }
  entry.song.preset = 'fingerstyle'
  const next = await inspectImport(audio(), signal, options, [entry])
  expect(next.music?.title).toBe('小雨')
  expect(next.key).toBe(key)
  expect(separate).toHaveBeenCalledTimes(1)
  expect(originalFile).not.toHaveBeenCalled()
})

test('曲谱按原文件摘要区分，同名不同字节可并存，改名不影响命中', async () => {
  const text = decodeURIComponent(sample.split(',')[1]!)
  const file = new File([text], '练习.json')
  const data = await readMusic(file, signal)
  const entry = {
    ...saved(createHash('sha256').update(text).digest('hex')),
    data,
    song: buildSong(data),
  }
  const next = await inspectImport(new File([text + '\n'], file.name), signal, options, [entry])
  expect(next.music?.title).toBe(entry.song.title)
  expect(next.key).not.toBe(entry.fileKey)
  const again = await inspectImport(new File([text], '另一个名字.json'), signal, options, [entry])
  expect(again.duplicate).toBe(entry)
})

test('没有 Web Crypto 的局域网页仍按相同的文件摘要检查音频和曲谱', async () => {
  vi.stubGlobal('crypto', {})
  try {
    const entry = saved(key, '小雨')
    expect((await inspectImport(audio('其他.wav'), signal, options, [entry])).duplicate).toBe(entry)
    const text = decodeURIComponent(sample.split(',')[1]!)
    const file = new File([text], '练习.json')
    const parsed = await inspectImport(file, signal, options, [])
    expect(parsed.key).toBe(createHash('sha256').update(text).digest('hex'))
    expect(originalFile).not.toHaveBeenCalled()
    expect(separate).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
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

test('重新识别改选另一首已保存的录音，仍须命中那份文件', async () => {
  const source = saved('other', '原来的曲子')
  const existing = { ...saved(key), id: 'existing' }
  const next = await inspectImport(audio(), signal, options, [source, existing], source)
  expect(next.duplicate).toBe(existing)
  expect(separate).not.toHaveBeenCalled()
})

test('原文件、明确重新识别的结果和有相同复核标识的另一份配对文件分别判断', () => {
  const row = saved(key)
  if (row.data?.format !== 'JSON') throw new Error()
  Object.assign(row.data.sheet, { nativeVersion: 1, nativeKey: 'f'.repeat(64) })
  expect(duplicateOf([row], { fileKey: key })).toBe(row)
  expect(duplicateOf([row], { fileKey: 'other', data: row.data })).toBeUndefined()
  expect(duplicateOf([row], { fileKey: key, data: row.data }, true)).toBe(row)
  expect(duplicateOf([row], { fileKey: key }, true)).toBeUndefined()
  expect(duplicateOf([{ ...row, deleted: true }], { fileKey: key })).toBeUndefined()
})

test('非安全上下文分块摘要与系统结果一致，允许中途取消', async () => {
  const data = new Uint8Array(1024 * 1024 + 71)
  data[data.length - 1] = 17
  const blob = new Blob([data])
  vi.stubGlobal('crypto', {})
  try {
    expect(await importKey(blob, signal)).toBe(createHash('sha256').update(data).digest('hex'))
    const controller = new AbortController()
    const processing = importKey(blob, controller.signal)
    controller.abort()
    await expect(processing).rejects.toMatchObject({ name: 'AbortError' })
  } finally {
    vi.unstubAllGlobals()
  }
})

test('转谱工具同时保存原音和已校谱伴奏时，两种文件入口都命中，且不误判别的配对文件', async () => {
  const entry = { ...saved('pair'), sourceKey: key }
  const original = await inspectImport(audio('重命名.mp3'), signal, options, [entry])
  expect(original.duplicate).toBe(entry)
  expect(separate).not.toHaveBeenCalled()
  expect(duplicateOf([entry], { fileKey: key })).toBe(entry)
  expect(duplicateOf([entry], { fileKey: 'pair' })).toBe(entry)
  expect(duplicateOf([entry], { fileKey: 'another' })).toBeUndefined()
  const direct = saved(key)
  expect(duplicateOf([direct], entry)).toBe(direct)
})
