import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import { Alert, Button, Collapse } from 'antd'
import { buildSong, type Definition } from '../../importer/files/definition'
import LocalUpload from '../../importer/files/LocalUpload'
import { applyResult, canEnhance, makeTask, nativeDownloads } from '../../importer/enhance/native'
import { createReviewRetry, reviewNotice } from '../../importer/enhance/reviewImport'
import { audioStage, downloadSize } from '../../importer/files/audioModes'
import type { Song } from '../../library/catalog/catalog'

type Draft = { data: Definition; preview: Song }
type Props = {
  data: Definition
  original: File
  backing: Blob
  disabled: boolean
  lock: (working: boolean) => void
  select: (draft: Draft) => void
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

export default function DesktopReview({ data, original, backing, disabled, lock, select }: Props) {
  const active = useRef<AbortController | null>(null)
  const retry = useMemo(() => createReviewRetry(data, original, backing), [data, original, backing])
  const [step, setStep] = useState<'export' | 'import' | 'review'>()
  const [notice, setNotice] = useState(reviewNotice(data))
  const [error, setError] = useState('')
  const busy = !!step
  const blocked = busy || disabled
  useLayoutEffect(() => () => active.current?.abort(), [])
  function cancel() {
    active.current?.abort()
    active.current = null
    if (step === 'review') setNotice('已取消复核，当前曲谱保持不变。')
    setStep(undefined)
    lock(false)
  }
  async function run(action: 'export' | 'review' | File) {
    if (disabled || active.current) return
    if (typeof action !== 'string' && !/\.nsresult$/i.test(action.name)) {
      setError('请选择本机工具生成的 .nsresult 结果文件。')
      return
    }
    const request = new AbortController()
    active.current = request
    setError('')
    setStep(typeof action === 'string' ? action : 'import')
    lock(true)
    try {
      if (action === 'review') {
        setNotice('正在准备复核…')
        const result = await retry(request.signal, (progress) => {
          if (request.signal.aborted) return
          const size = downloadSize(progress)
          setNotice(audioStage(progress) + (size ? ' · ' + size : '…'))
        })
        if (request.signal.aborted) return
        if ('fallback' in result && result.fallback)
          setNotice('复核仍未完成。可保存当前曲谱，或检查网络后重试。')
        else select(result)
        return
      }
      if (action === 'export') {
        const blob = await makeTask(data, original, backing, request.signal)
        if (!request.signal.aborted) downloadTask(blob)
        return
      }
      // 每次都以网页生成的原谱为基准，校验通过并能构建试听谱后才切换。
      const next = await applyResult(data, original, action, request.signal)
      if (request.signal.aborted) return
      const preview = buildSong({ ...next.data, author: next.data.author || '作者未知' })
      select({ data: next.data, preview })
    } catch (reason) {
      if (!request.signal.aborted) {
        if (action === 'review') setNotice('复核未完成，当前曲谱保持不变。')
        else
          setError(
            reason instanceof Error && !(reason instanceof DOMException)
              ? reason.message
              : '处理未完成，请重试或继续使用原谱。',
          )
      }
    } finally {
      if (active.current === request && !request.signal.aborted) {
        active.current = null
        setStep(undefined)
        lock(false)
      }
    }
  }
  return (
    <div className="review-fallback">
      <p className="draft-note" role="status">
        {notice}
        {step === 'review' ? (
          <Button type="link" onClick={cancel}>
            取消复核
          </Button>
        ) : (
          <Button type="link" disabled={blocked} onClick={() => void run('review')}>
            重试复核
          </Button>
        )}
      </p>
      {crypto.subtle && canEnhance(data) && (
        <Collapse
          ghost
          classNames={{ header: 'tools-trigger', body: 'tools-body' }}
          size="small"
          items={[
            {
              key: 'tools',
              label: '使用桌面工具复核',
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
                        onClick={() => void run('export')}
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
                    任务含人声，请勿分享。工具暂无发布者签名，若系统阻止运行，可直接使用当前曲谱。
                  </p>
                  {busy && step !== 'review' && (
                    <Button type="link" onClick={cancel}>
                      取消处理
                    </Button>
                  )}
                  {error && <Alert type="warning" title={error} showIcon />}
                </>
              ),
            },
          ]}
        />
      )}
    </div>
  )
}
