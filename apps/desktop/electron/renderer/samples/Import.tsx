import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Progress } from 'antd'
import { UploadOutlined } from '@ant-design/icons'
import LocalUpload from '../../../src/importer/files/LocalUpload'
import { ClipError } from '../compare/listening/levels'
import { describe, type Bank } from './bank'
import { readSamples } from './read'

export function ImportSamples({
  bank,
  onChange,
  open,
  disabled,
  rotate,
  keyUp,
}: {
  bank?: Bank
  onChange: (bank?: Bank) => void
  open: boolean
  disabled: boolean
  rotate: boolean
  keyUp: boolean
}) {
  const [state, setState] = useState<{ done: number; total: number }>()
  const [error, setError] = useState('')
  const current = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    if (!open) return
    return () => current.current?.abort()
  }, [open])
  async function read(files: File[]) {
    const task = new AbortController()
    current.current?.abort()
    current.current = task
    setError('')
    const progress = (done: number) => setState({ done, total: files.length })
    progress(0)
    try {
      const next = await readSamples(files, task.signal, progress, keyUp)
      if (!task.signal.aborted) onChange(next)
    } catch (e) {
      if (!task.signal.aborted)
        setError(e instanceof ClipError ? e.message : '单音读取失败，请检查文件完整性后重试。')
    } finally {
      if (current.current === task) {
        current.current = undefined
        setState(undefined)
      }
    }
  }
  return (
    <>
      {state ? (
        <Flex gap={12} align="center">
          <Progress
            percent={Math.round((100 * state.done) / state.total)}
            format={() => state.done + ' / ' + state.total}
          />
          <Button onClick={() => current.current?.abort()}>取消读取</Button>
        </Flex>
      ) : (
        <Flex align="center" gap={12} wrap>
          <LocalUpload accept=".wav,.flac" multiple onFiles={read} disabled={disabled}>
            <Button icon={<UploadOutlined aria-hidden />} disabled={disabled}>
              {keyUp ? (bank ? '更换松键声' : '选择松键录音') : bank ? '更换单音' : '选择钢琴单音'}
            </Button>
          </LocalUpload>
          {bank && (
            <>
              <span>{keyUp ? bank.size + ' 份松键录音' : describe(bank)}</span>
              <Button
                disabled={disabled}
                type="link"
                onClick={() => {
                  setError('')
                  onChange()
                }}
              >
                清除采样
              </Button>
            </>
          )}
        </Flex>
      )}
      {!bank && !state && (
        <p>
          {keyUp
            ? '选择独立的松键录音，如 C4up.wav、F#3up.flac。每个音高一份，截取起音后最多 0.35 秒。'
            : rotate
              ? '选同一琴键、同一力度的多次录音，例如 C4v5r1.wav、C4v5r2.wav。每档最多 8 次。'
              : '选同一琴键由轻到重的多份录音，例如 C4v5.wav、C4v11.wav。档号从 1 到 16。'}
          支持 WAV 和 FLAC。只在本机使用，试用时保留至恢复原声或退出。
        </p>
      )}
      {error && <Alert type="warning" showIcon title={error} />}
    </>
  )
}
