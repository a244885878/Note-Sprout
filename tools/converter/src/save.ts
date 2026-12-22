import { commit, listSaved, storageError } from '../../../apps/desktop/src/collection/cache'
import { prepare, normalizeTitle } from '../../../apps/desktop/src/importer/definition'
import type { pack } from './score'

type Sheet = ReturnType<typeof pack>
type Picker = (options: { mode: 'readwrite'; id: string }) => Promise<FileSystemDirectoryHandle>
const picker = (window as Window & { showDirectoryPicker?: Picker }).showDirectoryPicker
export const offline = location.protocol === 'file:'
export const local = !offline && document.body.dataset.local === 'true'
export const canChoose = offline && !!picker
let project: FileSystemDirectoryHandle | undefined

export function download(sheet: Sheet) {
  const anchor = document.createElement('a')
  anchor.download = sheet.title.replace(/[\\/:*?"<>|]/g, '-') + '.notes.json'
  const file = new Blob([JSON.stringify(sheet)], { type: 'application/json' })
  anchor.href = URL.createObjectURL(file)
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}
async function folder() {
  if (!project) {
    const dir = await picker!.call(window, { mode: 'readwrite', id: 'notesprout' })
    try {
      const read = async (name: string) => (await (await dir.getFileHandle(name)).getFile()).text()
      const pkg = JSON.parse(await read('package.json'))
      if (
        pkg.name !== 'note-sprout' ||
        !(await read('.gitignore')).split(/\r?\n/).includes('/local-resources/')
      )
        throw new Error()
    } catch {
      throw new Error('请选择音芽项目根目录，或点「导出」后在音芽曲库中添加。')
    }
    project = dir
  }
  const resources = await project.getDirectoryHandle('local-resources', { create: true })
  return resources.getDirectoryHandle('scores', { create: true })
}
async function saveFile(sheet: Sheet) {
  const dir = await folder()
  for await (const item of dir.values()) {
    if (item.kind !== 'file' || !item.name.endsWith('.notes.json')) continue
    const file = await item.getFile()
    if (file.size > 262144) continue
    const existing = await file
      .text()
      .then((s) => JSON.parse(s))
      .catch(() => null)
    if (
      typeof existing?.title === 'string' &&
      normalizeTitle(existing.title) === normalizeTitle(sheet.title)
    )
      throw new Error('已有同名曲目，请修改曲名后重试。')
  }
  const file = await dir.getFileHandle(crypto.randomUUID() + '.notes.json', { create: true })
  const writer = await file.createWritable()
  await writer.write(JSON.stringify(sheet))
  await writer.close()
  return '曲谱已写入项目 local-resources/scores/。请刷新本机音芽页面，在曲库中选曲。'
}
export async function save(sheet: Sheet, recording?: File, backing?: Blob) {
  if (!normalizeTitle(sheet.title) || normalizeTitle(sheet.title) === '窗台上的芽')
    throw new Error('请换一个曲名再保存。')
  if (offline) {
    try {
      return await saveFile(sheet)
    } catch (error) {
      project = undefined
      throw error
    }
  }
  const records = await listSaved()
  const data = {
    format: 'JSON' as const,
    backing: !!backing,
    title: sheet.title,
    author: sheet.author,
    sheet,
  }
  const name = prepare(
    data,
    '',
    records.map((row) => row.data?.title ?? ''),
  )
  if (local && !backing) {
    const response = await fetch('./import-score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NoteSprout': 'converter' },
      body: JSON.stringify(sheet),
    })
    const { message } = await response.json()
    if (response.status !== 201) throw new Error(message || '请检查本地开发服务。')
    return message as string
  }
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  try {
    await commit(
      { id, name, revision: 1, data, raw: '' },
      backing ? recording : undefined,
      false,
      backing,
    )
  } catch (error) {
    throw new Error(storageError(error), { cause: error })
  }
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('notesprout.library')
    channel.postMessage('changed')
    channel.close()
  }
  return '已加入此浏览器的音芽曲库。请刷新音芽页面，点击曲名选曲。'
}
