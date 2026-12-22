import { setBacking } from './preview'
import { musicFiles } from '../../../apps/desktop/src/importer/read'
import { edit, element, original, silence, changed } from './editor'
import { read, pack, type Draft } from './score'
import { canChoose, offline, local, download, save } from './save'

const file = element('file'),
  drop = element('drop'),
  status = element('status')
const title = element('title'),
  author = element('author'),
  tempo = element('tempo')
const result = element('result'),
  saveButton = element('save'),
  editor = element('editor')
const track = element<HTMLSelectElement>('track')
const focus = element<HTMLSelectElement>('focus')
const remove = element('remove')
let backing: Blob | undefined
let mode = 'auto'
if (offline) {
  focus.value = mode = 'solo'
  focus.hidden = true
  element('modeLabel').hidden = true
  element('modeTip').textContent =
    '离线版适合独奏和哼唱。要分离人声与伴奏，请从音芽网页打开转谱工具。'
}
let draft: Draft | undefined, request: AbortController | undefined
let recording: File | undefined
focus.onchange = async () => {
  if (recording && !(await openFile(recording))) focus.value = mode
  else mode = focus.value
}
let saving = false,
  dirty = false
const message = (reason: unknown) =>
  reason instanceof Error && !(reason instanceof DOMException)
    ? reason.message
    : '无法完成操作，请检查文件和保存权限，也可以先导出曲谱。'

function destination() {
  if (backing) return '加入曲库会保留分轨伴奏。导出的 JSON 仅含曲谱与歌词。'
  if (local) return '只把曲谱写入本机项目，原录音不随曲谱保存。'
  if (!offline) return '加入此浏览器的本机曲库，其他访客看不到。'
  if (canChoose) return '可选音芽项目根目录，或导出后在音芽中添加。'
  return '请先导出曲谱，在音芽「添加曲子」中选择导出的文件。'
}
function updateDestination() {
  element('destination').textContent = destination()
  saveButton.hidden = offline && !canChoose
  saveButton.textContent = !backing && (local || offline) ? '保存到项目' : '加入音芽曲库'
}
function clearAudio() {
  silence()
  if (original.src) URL.revokeObjectURL(original.src)
  original.removeAttribute('src')
  original.load()
  setBacking()
  backing = recording = undefined
}
remove.onclick = () => {
  if (saving || request || (dirty && !confirm('移除文件会清除未保存的修改，继续吗？'))) return
  clearAudio()
  dirty = false
  draft = undefined
  edit()
  track.onchange = null
  track.replaceChildren()
  editor.hidden = true
  drop.removeAttribute('data-loaded')
  remove.hidden = true
  title.value = author.value = tempo.value = file.value = ''
  element('fileName').textContent = status.textContent = ''
  element('open').textContent = '选择曲谱或音频'
  element('start').hidden = false
  element('open').focus()
}
updateDestination()
file.accept = musicFiles
element('open').onclick = () => file.click()
file.onchange = () => {
  if (file.files?.[0]) void openFile(file.files[0])
  file.value = ''
}
element('cancel').onclick = () => request?.abort()
drop.ondragover = (e) => {
  e.preventDefault()
  drop.classList.add('over')
}
drop.ondragleave = () => drop.classList.remove('over')
drop.ondrop = (e) => {
  e.preventDefault()
  drop.classList.remove('over')
  const files = e.dataTransfer?.files
  if (files?.length === 1) void openFile(files[0]!)
  else status.textContent = '请一次选择一首曲子。'
}
editor.oninput = (ev) => {
  if (ev.target === track || ev.target === element('bar')) return
  dirty = true
  changed()
}
async function openFile(selected: File) {
  if (saving || request) return
  if (dirty && !confirm('换曲会清除未保存的修改，继续吗？')) return
  silence()
  const token = new AbortController()
  request = token
  remove.disabled = element('open').disabled = focus.disabled = true
  element('cancel').hidden = false
  status.textContent = '正在本机分析 ' + selected.name + '…'
  status.dataset.error = 'false'
  editor.hidden = true
  try {
    const input = await read(
      selected,
      token.signal,
      focus.value === 'solo' ? 'solo' : focus.value === 'song' ? 'song' : 'auto',
      (value) => {
        status.textContent =
          value < 14
            ? '正在加载分轨模型…'
            : value < 97
              ? '正在本机分离人声与伴奏 ' + value + '%，可能需要几分钟'
              : '正在识别音符与和弦…'
      },
    )
    token.signal.throwIfAborted()
    clearAudio()
    backing = input.backing
    setBacking(backing)
    updateDestination()
    tempo.readOnly = !!backing
    tempo.title = backing ? '跟随原曲伴奏，速度可在音芽中调节。' : ''
    drop.dataset.loaded = 'true'
    remove.hidden = false
    original.hidden = !input.audio
    if (input.audio) original.src = URL.createObjectURL(selected)
    recording = input.audio ? selected : undefined
    draft = structuredClone(input.draft)
    edit(draft)
    title.value = draft.title
    author.value = draft.author
    const options = input.alternatives ?? []
    element('tracks').hidden = options.length < 2
    track.replaceChildren(
      new Option('自动选择', '-1'),
      ...options.map((entry, i) => new Option(entry.name, String(i))),
    )
    let last = track.value
    track.onchange = () => {
      if (dirty && !confirm('更换声部会重新生成曲谱，继续吗？')) {
        track.value = last
        return
      }
      try {
        draft = options[Number(track.value)]?.read() ?? structuredClone(input.draft)
        edit(draft)
        dirty = false
        last = track.value
      } catch (error) {
        track.value = last
        result.textContent = message(error)
      }
    }
    dirty = false
    element('fileName').textContent =
      selected.name + '  ·  ' + (selected.size / 1048576).toFixed(2) + ' MB'
    element('open').textContent = '更换文件'
    element('start').hidden = true
    element('help').textContent =
      '点选一格调整音高和力度，横线表示延续前音。试听从本小节开始。' +
      (backing
        ? '休表示不用按键。试听包含分离的伴奏，旋律与和弦为估算。'
        : input.audio
          ? '节拍和和弦为估算。'
          : '')
    status.textContent = ''
    return true
  } catch (error) {
    status.dataset.error = String(!token.signal.aborted)
    status.textContent = token.signal.aborted ? '已取消读取。' : message(error)
  } finally {
    editor.hidden = !draft
    remove.disabled = element('open').disabled = focus.disabled = false
    element('cancel').hidden = true
    request = undefined
  }
}
async function submit(toLibrary: boolean) {
  if (saving || request || !draft) return
  silence()
  result.dataset.error = 'false'
  saving = true
  editor.inert = true
  remove.disabled = element('open').disabled = focus.disabled = true
  try {
    const sheet = pack({
      ...draft,
      title: title.value,
      author: author.value,
      bpm: tempo.valueAsNumber,
    })
    if (toLibrary) {
      result.textContent = '正在保存…'
      result.textContent = await save(sheet, recording, backing)
    } else {
      download(sheet)
      result.textContent = backing
        ? '已导出曲谱。要保留分轨伴奏，请再点「加入音芽曲库」。'
        : '已请求下载，请在音芽「添加曲子」中选择保存的 .notes.json 文件。'
    }
    if (toLibrary || !backing) dirty = false
  } catch (error) {
    result.dataset.error = 'true'
    result.textContent =
      error instanceof DOMException && error.name === 'AbortError' ? '已取消保存。' : message(error)
  } finally {
    saving = false
    editor.inert = false
    remove.disabled = element('open').disabled = focus.disabled = false
    result.scrollIntoView({ block: 'nearest' })
  }
}
saveButton.onclick = () => void submit(true)
element('export').onclick = () => void submit(false)
