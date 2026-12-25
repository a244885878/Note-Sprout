import { useLayoutEffect, useRef, useState } from 'react'
import { DownloadOutlined, SlidersOutlined, UploadOutlined } from '@ant-design/icons'
import { Alert, Button, Collapse, Segmented } from 'antd'
import { buildSong, type Definition } from '../importer/definition'
import LocalUpload from '../importer/LocalUpload'
import { applyResult, makeTask, nativeDownloads } from '../importer/native'
import type { Song } from '../library/catalog'

type Draft = { data: Definition; preview: Song }
type Result = Draft & { pitchChanges: number; touchChanges: number }
type Props = {
  cached: boolean
  data: Definition
  original: File
  backing: Blob
  disabled: boolean
  enhanced: boolean
  lock: (working: boolean) => void
  select: (draft?: Draft) => void
}

function downloadTask(blob: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = '音芽分析.nsjob'
  try {
    link.click()
  } finally {
    // 浏览器需要一点时间接手下载。不要在页面中长期保留整首音频的引用。
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
}

export default function NativeEnhance({
  cached,
  data,
  original,
  backing,
  disabled,
  enhanced,
  lock,
  select,
}: Props) {
  const active = useRef<AbortController | null>(null)
  const [step, setStep] = useState<'export' | 'import'>()
  const [result, setResult] = useState<Result>()
  const [error, setError] = useState('')
  const busy = !!step
  const blocked = busy || disabled
  const hint =
    step === 'export'
      ? '正在生成任务'
      : step === 'import'
        ? '正在核对结果'
        : result
          ? enhanced
            ? '已选增强谱'
            : '已选原谱'
          : cached
            ? '沿用本机伴奏，无需重新分轨'
            : '可选 · 核对音高与触键'

  useLayoutEffect(() => () => active.current?.abort(), [])
  function cancel() {
    active.current?.abort()
    active.current = null
    setStep(undefined)
    lock(false)
  }
  async function run(file?: File) {
    if (disabled || active.current) return
    if (file && !/\.nsresult$/i.test(file.name)) {
      setError('请选择本机工具生成的 .nsresult 结果文件。')
      return
    }
    const request = new AbortController()
    active.current = request
    setError('')
    setStep(file ? 'import' : 'export')
    lock(true)
    try {
      if (!file) {
        const blob = await makeTask(data, original, backing, request.signal)
        if (!request.signal.aborted) downloadTask(blob)
        return
      }
      // 每次都以网页生成的原谱为基准，校验通过并能构建试听谱后才切换。
      const next = await applyResult(data, original, file, request.signal)
      if (request.signal.aborted) return
      if (cached && !next.pitchChanges && !next.touchChanges) {
        setResult(undefined)
        select(undefined)
        setError('这份结果与原谱相同，无需另存。可以返回曲库直接选用原谱。')
        return
      }
      const preview = buildSong({ ...next.data, author: next.data.author || '作者未知' })
      const checked = { ...next, preview }
      setResult(checked)
      select(checked)
    } catch (reason) {
      if (!request.signal.aborted)
        setError(
          reason instanceof Error && !(reason instanceof DOMException)
            ? reason.message
            : file
              ? '无法导入结果，请重新选择文件。'
              : '未能生成任务，请重试。',
        )
    } finally {
      if (active.current === request && !request.signal.aborted) {
        active.current = null
        setStep(undefined)
        lock(false)
      }
    }
  }
  return (
    <Collapse
      className="native-enhance"
      defaultActiveKey={cached ? ['native'] : []}
      classNames={{ header: 'native-trigger', body: 'native-body' }}
      ghost
      expandIconPlacement="end"
      items={[
        {
          key: 'native',
          label: (
            <span className="native-heading">
              <SlidersOutlined aria-hidden="true" />
              <strong>本机增强</strong>
              <small>{hint}</small>
            </span>
          ),
          children: (
            <>
              <ol className="native-steps">
                {nativeDownloads.length > 0 && (
                  <li>
                    <span>首次使用，请按电脑系统下载工具。</span>
                    <div className="native-downloads">
                      {nativeDownloads.map(({ label, url }) => (
                        <Button
                          key={url}
                          type="link"
                          href={url}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          disabled={blocked}
                          icon={<DownloadOutlined aria-hidden="true" />}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </li>
                )}
                <li>
                  <span>用工具打开下载的 .nsjob 任务，保留当前窗口。</span>
                  <Button
                    onClick={() => void run()}
                    disabled={blocked}
                    loading={step === 'export'}
                    icon={<DownloadOutlined aria-hidden="true" />}
                  >
                    下载任务
                  </Button>
                </li>
                <li>
                  <span>在同一文件夹里选择生成的 .nsresult 文件。</span>
                  <LocalUpload
                    accept=".nsresult"
                    disabled={blocked}
                    onFiles={([file]) => {
                      if (file) void run(file)
                    }}
                  >
                    <Button
                      disabled={blocked}
                      loading={step === 'import'}
                      icon={<UploadOutlined aria-hidden="true" />}
                    >
                      导入结果
                    </Button>
                  </LocalUpload>
                </li>
              </ol>
              <p className="native-privacy">
                仅调整人声主旋律，叠唱可能有误，保存前可对比试听。任务含人声，请勿分享。工具暂无发布者签名，如系统阻止运行，可继续使用原谱。
              </p>
              {busy && (
                <Button type="link" onClick={cancel}>
                  取消处理
                </Button>
              )}
              {error && <Alert type="warning" title={error} showIcon />}
              {result && (
                <div className="native-compare">
                  <Segmented
                    aria-label="选择试听和保存的曲谱"
                    options={['原谱', '增强谱']}
                    value={enhanced ? '增强谱' : '原谱'}
                    disabled={blocked}
                    onChange={(version) => select(version === '增强谱' ? result : undefined)}
                  />
                  <span role="status">
                    音高调整 {result.pitchChanges} 处，触键调整 {result.touchChanges} 处。
                    {cached ? '可切换试听，只有增强谱会另存。' : '上方试听和保存都使用当前版本。'}
                  </span>
                </div>
              )}
            </>
          ),
        },
      ]}
    />
  )
}
