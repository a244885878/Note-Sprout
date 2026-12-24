import { audioModes, audioTip, type AudioMode } from '../importer/audioModes'
import { SeparationError, type ImportOptions } from '../transcribe/separate'
import { recommendScore } from '../piano/recommendation'
import { useEffect, useMemo, useRef, useState } from 'react'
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
  readAudio,
  readMusic,
  readWords,
  sample,
} from '../importer/read'
import { buildSong, copyTitle, type Definition } from '../importer/definition'
import type { Song } from '../library/catalog'
import { useCollection, type Entry } from './context'
import { originalFile } from './cache'
import LocalUpload from '../importer/LocalUpload'
import Preview from './Preview'
import ImportProgress from './ImportProgress'
import AlignLyrics, { type Alignment } from '../lyrics/alignment/AlignLyrics'
import ImportLyrics from '../lyrics/ImportLyrics'
import { savedText } from '../lyrics/source'
import './import.css'

type Props = {
  source?: Entry
  back: () => void
  select: (song: Song) => void
  busy: boolean
  setBusy: (busy: boolean) => void
}
export default function ImportForm({ back, select, busy, setBusy, source }: Props) {
  const { add, ready, entries } = useCollection()
  const attempt = useRef<AbortController | null>(null)
  const alignment = useRef<Alignment>(null)
  const [item, setItem] = useState<{
    data: Definition
    file: File
    preview: Song
    backing?: Blob
    original: boolean
    audioLyrics?: string[]
  }>()
  const [progress, setProgress] = useState<number>()
  const [mode, setMode] = useState<AudioMode>('auto')
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [raw, setRaw] = useState<string | undefined>(source?.raw)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<File[]>()
  const [reading, setReading] = useState<Pick<File, 'name'>>()
  const loading = !!reading
  const [drag, setDrag] = useState(false)
  const preview = item?.preview
  const recommendation = preview && recommendScore(preview.solo)
  const words = useMemo(
    () => (item ? importWords(item.preview, item.audioLyrics, raw) : (raw ?? '')),
    [item, raw],
  )
  useEffect(() => () => attempt.current?.abort(), [])
  function clearFile() {
    setRaw(source?.raw)
    setItem(undefined)
    setTitle('')
    setAuthor('')
    setError('')
  }
  async function read(files: File[], original = false) {
    if ((!files.length && !original) || busy || loading) return
    setRetry(undefined)
    const tunes = files.filter((file) => !isLyric(file))
    const words = files.filter(isLyric)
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
        const { audioLyrics, ...data } = source
          ? await readAudio(file, request.signal, options, {
              title: copyTitle(
                source.song.title,
                entries.map((row) => row.song.title),
              ),
              author: source.song.author,
            })
          : await readMusic(file, request.signal, options)
        if (request.signal.aborted) return
        const preview = buildSong({ ...data, author: data.author || '作者未知' })
        setItem({ data, file, preview, backing, audioLyrics, original })
        setTitle(data.title)
        setAuthor(data.author)
      }
      if (words[0]) {
        const content = await readWords(words[0])
        if (!request.signal.aborted) setRaw(content)
      }
    } catch (reason) {
      if (!request.signal.aborted) {
        if (!original && reason instanceof SeparationError) setRetry(files)
        setError(
          reason instanceof Error && !(reason instanceof DOMException)
            ? reason.message
            : '无法读取文件，请检查文件后重试。',
        )
      }
    } finally {
      if (!request.signal.aborted) setReading(undefined)
    }
  }
  async function submit() {
    if (!ready || !item || loading || busy || !title.trim()) return
    setBusy(true)
    setError('')
    try {
      const data = { ...item.data, title: title.trim(), author: author.trim() || '作者未知' }
      const text = savedText(item.preview, words)
      const prior =
        item.original && source?.raw === text && alignment.current?.automatic
          ? source.aligned
          : undefined
      const aligned = text ? (prior ?? (await alignment.current?.forSave())) : undefined
      select(
        await add(
          data,
          text,
          data.format === '音频' || item.backing ? item.file : undefined,
          item.backing,
          aligned,
        ),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能保存，请重试。')
      setBusy(false)
    }
  }
  const disabled = busy || loading
  return (
    <Form className="import-form" onFinish={submit}>
      <div
        className="file-block"
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setDrag(true)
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
        {reading ? (
          <ImportProgress
            file={reading}
            progress={progress}
            cancel={() => {
              attempt.current?.abort()
              setReading(undefined)
            }}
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
            <Preview song={preview} />
            <LocalUpload
              disabled={busy}
              multiple
              accept={(source ? audioFiles : musicFiles) + ',' + lyricFiles}
              onFiles={read}
            >
              <Button disabled={busy}>更换</Button>
            </LocalUpload>
            <Button
              type="text"
              icon={<CloseOutlined aria-hidden="true" />}
              disabled={busy}
              aria-label="移除文件"
              onClick={clearFile}
            >
              移除
            </Button>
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
      {!item && !loading && (
        <div className="audio-mode">
          <span>音频识别</span>
          <Segmented<AudioMode>
            aria-label="音频识别"
            value={mode}
            onChange={setMode}
            options={audioModes}
          />
          <small>{audioTip(mode)}</small>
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
      {!item && !loading && !source && (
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
            <span>最长 6 分钟，最大 64 MB。</span>
          </p>
        </div>
      )}
      {item && (
        <>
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
        {item?.backing && !item.preview.solo.instrumental && (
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
      {error && !retry && <Alert type="error" title={error} showIcon />}
      <div className="import-actions">
        <small>文件仅保存在本机，请使用有权用于学习的曲目。</small>
        <Button disabled={busy} onClick={back}>
          取消
        </Button>
        <Button
          type="primary"
          loading={busy}
          disabled={!ready || !item || loading || !title.trim()}
          htmlType="submit"
        >
          {source ? '另存并选用' : '添加并选用'}
        </Button>
      </div>
    </Form>
  )
}
