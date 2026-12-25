import { audioModes, audioTip, type AudioMode } from '../importer/audioModes'
import { SeparationError, type ImportOptions } from '../transcribe/separate'
import { recommendScore } from '../piano/recommendation'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Form, Input, Tag, Segmented, Tooltip } from 'antd'
import {
  DownloadOutlined,
  CloseOutlined,
  ExportOutlined,
  FolderOpenOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import {
  audioFiles,
  isAudio,
  musicFiles,
  lyricFiles,
  isLyric,
  importWords,
  readWords,
  sample,
} from '../importer/read'
import { buildSong, copyTitle, type Definition } from '../importer/definition'
import { enhancedKey } from '../importer/fileKey'
import { canEnhance } from '../importer/native'
import type { Song } from '../library/catalog'
import { useCollection, type Entry } from './context'
import { originalFile } from './cache'
import { byTitle, inspectImport } from './duplicate'
import LocalUpload from '../importer/LocalUpload'
import Preview from './Preview'
import ImportProgress from './ImportProgress'
import NativeEnhance from './NativeEnhance'
import AlignLyrics, { type Alignment } from '../lyrics/alignment/AlignLyrics'
import ImportLyrics from '../lyrics/ImportLyrics'
import { savedText } from '../lyrics/source'
import sprout from '@/assets/sprout.svg'
import './import.css'

export type ImportSource = Entry & { action: 'recognize' | 'enhance' }
type Props = {
  source?: ImportSource
  back: () => void
  select: (song: Song) => void
  busy: boolean
  setBusy: (busy: boolean) => void
}
export default function ImportForm({ back, select, busy, setBusy, source }: Props) {
  const { add, ready, entries } = useCollection()
  const cached = source?.action === 'enhance'
  const attempt = useRef<AbortController | null>(null)
  const fileBlock = useRef<HTMLDivElement>(null)
  const previousHeight = useRef(0)
  const saving = useRef(false)
  const alignment = useRef<Alignment>(null)
  const [item, setItem] = useState<{
    data: Definition
    file: File
    fileKey?: string
    preview: Song
    enhanced?: { data: Definition; preview: Song }
    previewRevision?: number
    backing?: Blob
    original: boolean
    audioLyrics?: string[]
  }>()
  const [enhancing, setEnhancing] = useState(false)
  const [progress, setProgress] = useState<number>()
  const [mode, setMode] = useState<AudioMode>('auto')
  const [title, setTitle] = useState(() =>
    cached
      ? copyTitle(
          source.song.title,
          entries.map((row) => row.song.title),
        )
      : '',
  )
  const [author, setAuthor] = useState(cached ? source.song.author : '')
  const [raw, setRaw] = useState<string | undefined>(source?.raw)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<File[]>()
  const [duplicate, setDuplicate] = useState<{ id: string; otherVersion?: File[] }>()
  const [reading, setReading] = useState<Pick<File, 'name'>>()
  const [slow, setSlow] = useState(false)
  const loading = !!reading
  const checking = loading && !item && !source && progress === undefined
  const showOptions = !item && (!loading || checking)
  const [drag, setDrag] = useState(false)
  const preview = item?.enhanced?.preview ?? item?.preview
  const existing = duplicate && entries.find((row) => row.id === duplicate.id)
  const otherVersion = duplicate?.otherVersion
  const sameFile = !source && item?.fileKey && entries.find((row) => row.fileKey === item.fileKey)
  const nativeKey = enhancedKey(item?.enhanced?.data)
  const sameResult = nativeKey && entries.find((row) => enhancedKey(row.data) === nativeKey)
  const conflict = sameResult || sameFile || (item && byTitle(entries, title))
  const recommendation = preview && recommendScore(preview.solo)
  const words = useMemo(
    () => (item ? importWords(item.preview, item.audioLyrics, raw) : (raw ?? '')),
    [item, raw],
  )
  useEffect(() => () => attempt.current?.abort(), [])
  useEffect(() => {
    if (source?.action !== 'enhance') return
    let current = true
    // 只读已入库的两条音轨。不能走重新识别的 inspectImport，也不允许更换音源。
    void Promise.all([originalFile(source.id), originalFile('backing:' + source.id)])
      .then(([audio, backing]) => {
        if (!current) return
        if (!audio?.size || !backing?.size) {
          const missing = !audio?.size ? (!backing?.size ? '原音频和伴奏' : '原音频') : '伴奏'
          setError('本机缺少这首曲子的' + missing + '，无法增强。曲库里的原谱仍可使用。')
          return
        }
        if (!source.data || !canEnhance(source.data)) {
          setError('这份曲谱不支持本机增强，请返回曲库选用原谱。')
          return
        }
        setItem({
          data: source.data,
          file: new File([audio], source.song.title, { type: audio.type }),
          fileKey: source.fileKey,
          backing,
          preview: source.song,
          original: true,
        })
      })
      .catch(() => {
        if (current) setError('无法读取本机音轨，请检查浏览器存储权限后重试。原谱未改动。')
      })
    return () => {
      current = false
    }
  }, [source])
  useLayoutEffect(() => {
    const block = fileBlock.current
    const from = previousHeight.current
    previousHeight.current = 0
    if (
      !block ||
      !from ||
      !existing ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    // 窄屏长曲名和操作按钮可能换行，只在确实需要更多空间时平滑调整高度。
    const to = block.getBoundingClientRect().height
    if (Math.abs(to - from) < 1) return
    const motion = block.animate(
      [
        { height: from + 'px', overflow: 'clip' },
        { height: to + 'px', overflow: 'clip' },
      ],
      { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    )
    return () => motion.cancel()
  }, [existing, duplicate])
  function clearFile() {
    setEnhancing(false)
    setRaw(source?.raw)
    setItem(undefined)
    setTitle('')
    setAuthor('')
    setError('')
  }
  async function read(files: File[], original = false, version = false) {
    if ((!files.length && !original) || busy || loading || enhancing) return
    if (files.some((file) => /\.ns(job|result)$/i.test(file.name))) {
      setError('请在「本机增强」中点击「导入结果」，选择 .nsresult 文件。')
      return
    }
    setRetry(undefined)
    if (!ready) {
      setError('请等待曲库载入后再添加。')
      return
    }
    const tunes = files.filter((file) => !isLyric(file))
    const words = files.filter(isLyric)
    if (cached && (original || tunes.length)) return
    if (tunes.length > 1 || words.length > 1) {
      setError('每次选择一首曲子，可同时选择一份歌词。')
      return
    }
    if (source && tunes[0] && !isAudio(tunes[0])) {
      setError('重新识别需要原音频，请选择 MP3、WAV 等音频文件。')
      return
    }
    attempt.current?.abort()
    const request = new AbortController()
    attempt.current = request
    setError('')
    setReading(original && source ? { name: source.song.title } : (tunes[0] ?? words[0]))
    setSlow(false)
    const delay = window.setTimeout(() => {
      if (!request.signal.aborted) setSlow(true)
    }, 180)
    setProgress(undefined)
    let file = tunes[0]
    if (file && item) clearFile()
    try {
      if (original && source) {
        const audio = await originalFile(source.id)
        if (request.signal.aborted) return
        if (!audio?.size) throw new Error('本机没有保存原音频，请重新选择音频文件。旧谱仍可使用。')
        file = new File([audio], source.song.title, { type: audio.type })
      }
      if (file) {
        let backing: Blob | undefined
        const options: ImportOptions = {
          mode,
          progress: (value) => {
            if (!request.signal.aborted) setProgress(value)
          },
          store: (blob) => {
            backing = blob
          },
        }
        const result = await inspectImport(file, request.signal, options, entries, source, version)
        if (request.signal.aborted) return
        if (result.duplicate) {
          previousHeight.current = fileBlock.current?.getBoundingClientRect().height ?? 0
          setDuplicate({
            id: result.duplicate.id,
            otherVersion: result.identical ? undefined : files,
          })
          return
        }
        const { audioLyrics, ...data } = result.music
        const preview = buildSong({ ...data, author: data.author || '作者未知' })
        setDuplicate(undefined)
        setItem({ data, file, fileKey: result.key, preview, backing, audioLyrics, original })
        setTitle(data.title)
        setAuthor(data.author)
      }
      if (words[0]) {
        const content = await readWords(words[0])
        if (!request.signal.aborted) setRaw(content)
      }
    } catch (reason) {
      if (!request.signal.aborted) {
        setDuplicate(undefined)
        if (!original && reason instanceof SeparationError) setRetry(files)
        setError(
          reason instanceof Error && !(reason instanceof DOMException)
            ? reason.message
            : '无法读取文件，请检查文件后重试。',
        )
      }
    } finally {
      window.clearTimeout(delay)
      if (!request.signal.aborted) setReading(undefined)
    }
  }
  const disabled = busy || loading || enhancing
  const canSave =
    ready && !!item && !disabled && !!title.trim() && !conflict && (!cached || !!item.enhanced)
  async function submit() {
    if (!canSave || !item || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const data = {
        ...(item.enhanced?.data ?? item.data),
        title: title.trim(),
        author: author.trim() || '作者未知',
      }
      const text = savedText(item.preview, words)
      const prior =
        item.original && source?.raw === text && alignment.current?.automatic
          ? source.aligned
          : undefined
      const aligned =
        cached && source.raw === text
          ? source.aligned
          : text
            ? (prior ?? (await alignment.current?.forSave()))
            : undefined
      select(
        await add(data, text, {
          audio: data.format === '音频' || item.backing ? item.file : undefined,
          fileKey: item.fileKey,
          reanalyze: !!source,
          backing: item.backing,
          aligned,
        }),
      )
    } catch (e) {
      saving.current = false
      setError(e instanceof Error ? e.message : '未能保存，请重试。')
      setBusy(false)
    }
  }
  if (cached && !item)
    return (
      <div className="import-form">
        <Alert
          showIcon
          type={error ? 'warning' : 'info'}
          title={error || '正在读取本机原音和伴奏…'}
          action={<Button onClick={back}>返回曲库</Button>}
        />
      </div>
    )
  return (
    <Form className="import-form" onFinish={submit}>
      <div
        ref={fileBlock}
        className="file-block"
        data-drag={drag}
        data-matched={!!existing || cached}
        data-checking={checking}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled && !cached) setDrag(true)
        }}
        onDragLeave={(e) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
          setDrag(false)
        }}
        onDropCapture={(e) => {
          e.stopPropagation()
          e.preventDefault()
          setDrag(false)
          void read(Array.from(e.dataTransfer.files))
        }}
      >
        {reading && (!checking || slow) && (
          <ImportProgress
            file={reading}
            progress={progress}
            cancel={() => {
              attempt.current?.abort()
              setReading(undefined)
            }}
          />
        )}
        {(!reading || checking) && (
          <div className="file-choice" inert={checking}>
            {existing ? (
              <Alert
                role="status"
                showIcon
                icon={<img src={sprout} alt="" />}
                classNames={{
                  root: 'import-match',
                  icon: 'match-sprout',
                  section: 'match-details',
                  title: 'match-title',
                  description: 'match-hint',
                  actions: 'match-actions',
                }}
                title={'曲库里已有《' + existing.song.title + '》'}
                description={
                  !otherVersion
                    ? '不用重新识别，选用后就能弹。'
                    : existing.song.preset === 'fingerstyle'
                      ? '已有吉他指弹谱，新版本会单独保存。'
                      : '曲名相同，新版本会单独保存。'
                }
                action={
                  <>
                    <LocalUpload multiple accept={musicFiles + ',' + lyricFiles} onFiles={read}>
                      <Button type="text">换个文件</Button>
                    </LocalUpload>
                    {otherVersion && (
                      <Button onClick={() => void read(otherVersion, false, true)}>
                        导入新版本
                      </Button>
                    )}
                    <Button autoFocus type="primary" onClick={() => select(existing.song)}>
                      {otherVersion ? '选用原谱' : '直接选用'}
                    </Button>
                  </>
                }
              />
            ) : item && preview ? (
              <div className="parsed-file">
                <SoundOutlined aria-hidden="true" />
                <div>
                  <Tooltip title={item.file.name}>
                    <strong>{item.file.name}</strong>
                  </Tooltip>
                  <small>
                    {preview.format} · {preview.solo.measures.length} 小节 · {preview.solo.bpm} BPM
                  </small>
                </div>
                <Preview key={item.previewRevision ?? 0} song={preview} reference={item.preview} />
                {!cached && (
                  <>
                    <LocalUpload
                      disabled={disabled}
                      multiple
                      accept={(source ? audioFiles : musicFiles) + ',' + lyricFiles}
                      onFiles={read}
                    >
                      <Button disabled={disabled}>更换</Button>
                    </LocalUpload>
                    <Button
                      type="text"
                      icon={<CloseOutlined aria-hidden="true" />}
                      disabled={busy}
                      className="remove-file"
                      aria-label="移除文件"
                      onClick={clearFile}
                    >
                      移除
                    </Button>
                  </>
                )}
              </div>
            ) : source ? (
              <div className="parsed-file saved-audio">
                <SoundOutlined aria-hidden="true" />
                <div>
                  <Tooltip title={source.song.title}>
                    <strong>{source.song.title}</strong>
                  </Tooltip>
                  <small>用本机原音重新识别，试听后可另存。旧谱和歌词会保留。</small>
                </div>
                <span className="recognize-actions">
                  <Button type="primary" disabled={busy} onClick={() => void read([], true)}>
                    开始识别
                  </Button>
                  <LocalUpload disabled={busy} accept={audioFiles} onFiles={read}>
                    <Button disabled={busy}>改选文件</Button>
                  </LocalUpload>
                </span>
              </div>
            ) : (
              <LocalUpload
                disabled={busy}
                multiple
                accept={musicFiles + ',' + lyricFiles}
                onFiles={read}
              >
                <Button className="pick-music" type="text" disabled={busy}>
                  <FolderOpenOutlined aria-hidden="true" />
                  <span>
                    <strong>选择曲谱或音频</strong>
                    <small>也可以把曲子和歌词一起拖到这里</small>
                  </span>
                </Button>
              </LocalUpload>
            )}
          </div>
        )}
      </div>
      {showOptions && (
        <div className="audio-mode" inert={checking}>
          <span>音频识别</span>
          <Segmented<AudioMode>
            aria-label="音频识别"
            value={mode}
            onChange={setMode}
            options={audioModes}
          />
          <small className="mode-tips">
            {audioModes.map(({ value }) => (
              <span key={value} aria-hidden={value !== mode}>
                {audioTip(value)}
              </span>
            ))}
          </small>
          {error && retry && (
            <Alert
              type="error"
              title={error}
              showIcon
              action={
                <Button size="small" onClick={() => void read(retry)}>
                  重新识别
                </Button>
              }
            />
          )}
        </div>
      )}
      {showOptions && !source && (
        <div className="instructions" aria-label="格式建议">
          <p>
            <Tag variant="filled">首选</Tag>
            <b>音芽曲谱（.notes.json）</b>
            <span>
              保留旋律、和弦与歌词。
              <a href={sample} download="scale.notes.json">
                下载示例
              </a>
            </span>
          </p>
          <p>
            <Tag variant="filled">推荐</Tag>
            <b>MIDI、KAR、MusicXML</b>
            <span>优先选单旋律谱，MusicXML 请先解压。</span>
          </p>
          <p>
            <Tag variant="filled">音频</Tag>
            <b>MP3、WAV、M4A、FLAC 等</b>
            <span>最长 6 分钟，最大 64 MB。人声分轨后可选「本机增强（试用）」。</span>
          </p>
        </div>
      )}
      {item && (
        <>
          {item.backing && canEnhance(item.data) && (
            <NativeEnhance
              cached={cached}
              data={item.data}
              original={item.file}
              backing={item.backing}
              disabled={busy || loading}
              enhanced={!!item.enhanced}
              lock={setEnhancing}
              select={(enhanced) => {
                setItem((current) =>
                  current?.file === item.file
                    ? { ...current, enhanced, previewRevision: (current.previewRevision ?? 0) + 1 }
                    : current,
                )
              }}
            />
          )}
          {recommendation && (
            <p className="draft-note">
              <strong>自动推荐 · {recommendation.label}</strong> 常用音域 {recommendation.melody}。
              {recommendation.reason}
              选曲时自动匹配音区，保留当前乐器。
            </p>
          )}
          {item.backing && (
            <p className="draft-note">
              {item.preview.solo.instrumental
                ? '已提取器乐主奏。开启乐队时由你弹主奏，原曲中的其他乐器为你伴奏。同音区可能留有主奏原声。'
                : '已分离人声和伴奏。开启乐队时弹主旋律，关闭时弹和弦伴奏。音符与和弦为估算。'}
            </p>
          )}
          {item.data.format !== 'JSON' && (
            <p className="draft-note">
              已生成 4/4 拍单旋律草稿，和声为估算。
              {item.data.format === '音频'
                ? '混音可能识别不准，原音频会一并保留。'
                : '多声部、休止和节奏会简化。'}
              请先试听。
            </p>
          )}
          <div className="meta-fields">
            <label>
              曲名
              <Input
                aria-label="曲名"
                disabled={disabled}
                maxLength={30}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  setError('')
                }}
              />
            </label>
            <label>
              作者 <small>选填</small>
              <Input
                aria-label="作者"
                disabled={disabled}
                maxLength={50}
                placeholder="作者未知"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </label>
          </div>
        </>
      )}
      {!item && (
        <div className="converter-link">
          <span>识别有误时，可以试听并逐音校正。</span>
          <Button
            type="link"
            icon={<ExportOutlined aria-hidden="true" />}
            target="_blank"
            rel="noopener"
            href="./downloads/NoteSprout-Converter.html"
          >
            打开转谱工具
          </Button>
          <Button
            icon={<DownloadOutlined />}
            download="NoteSprout-Converter.html"
            href="./downloads/NoteSprout-Converter.html"
          >
            下载离线版
          </Button>
        </div>
      )}
      <div className="word-tools">
        <label htmlFor="new-lyrics">
          歌词{' '}
          <small>
            {preview?.format === '音频' && raw === undefined
              ? words
                ? '已读取内嵌歌词 · 可编辑'
                : '未找到可用歌词，可导入 LRC'
              : '选填 · 推荐带时间标记的 LRC'}
          </small>
        </label>
        {item?.backing && !item.preview.solo.instrumental && (!cached || words !== source.raw) && (
          <AlignLyrics
            ref={alignment}
            key={item.file.name + item.file.lastModified}
            source={{ file: item.file, backing: item.backing }}
            text={words}
            disabled={disabled}
            lock={setBusy}
            update={setRaw}
            error={setError}
          />
        )}
        <ImportLyrics disabled={disabled} onFile={(file) => read([file])} />
      </div>
      <Input.TextArea
        id="new-lyrics"
        disabled={disabled}
        value={words}
        onChange={(e) => {
          setRaw(e.target.value)
          setError('')
        }}
        rows={item ? 8 : 5}
        placeholder="每行一句，或粘贴带时间标记的 LRC 歌词"
      />
      {conflict && (
        <Alert
          type="warning"
          showIcon
          title={
            sameResult
              ? '这份增强谱已保存为《' + sameResult.song.title + '》。'
              : sameFile
                ? '这个文件已在曲库中。'
                : '曲库里已有同名曲目，请修改曲名。'
          }
          action={
            <Button size="small" disabled={disabled} onClick={() => select(conflict.song)}>
              选用已有曲目
            </Button>
          }
        />
      )}
      {error && !retry && <Alert type="error" title={error} showIcon />}
      <div className="import-actions">
        <small>
          {cached
            ? '选中增强谱后可另存为新曲目，原谱和歌词会保留。'
            : '文件仅保存在本机，请使用有权用于学习的曲目。'}
        </small>
        <Button disabled={busy} onClick={back}>
          取消
        </Button>
        <Button type="primary" loading={busy} disabled={!canSave} htmlType="submit">
          {source ? '另存并选用' : '添加并选用'}
        </Button>
      </div>
    </Form>
  )
}
