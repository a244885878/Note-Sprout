import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Modal } from 'antd'
import { calibrate, type Calibration } from '../../media/calibrate'
import { studio } from '../../playback/audio'

type Props = { volume: number; apply: (result: Calibration | undefined) => void; close: () => void }
export default function CalibrationDialog({ volume, apply, close }: Props) {
  const [open, show] = useState(false)
  useLayoutEffect(() => show(true), [])
  const active = useRef<AbortController | undefined>(undefined)
  const [phase, update] = useState('')
  const [result, set] = useState<Calibration>()
  const [error, report] = useState('')
  useEffect(() => {
    const invalidate = () => {
      active.current?.abort()
      set(undefined)
      report('设备或窗口状态已变化，请重新校准。')
    }
    const off = studio()?.onInterrupt(invalidate)
    navigator.mediaDevices?.addEventListener('devicechange', invalidate)
    return () => {
      off?.()
      navigator.mediaDevices?.removeEventListener('devicechange', invalidate)
      active.current?.abort()
    }
  }, [])
  function leave() {
    active.current?.abort()
    active.current = undefined
    show(false)
  }
  async function begin() {
    if (active.current || !volume) return
    set(undefined)
    report('')
    const request = new AbortController()
    active.current = request
    try {
      const answer = await calibrate(request, update)
      request.signal.throwIfAborted()
      if (answer) set(answer)
      else report('节拍不够清晰或延迟不稳定。请靠近耳机或扬声器后重试，也可以录完再手动对齐。')
    } catch {
      if (active.current === request)
        report(
          request.signal.aborted
            ? '试录已中断，麦克风已关闭。'
            : '未能完成试录，请检查麦克风权限和输出设备。',
        )
    } finally {
      if (active.current === request) {
        active.current = undefined
        update('')
      }
    }
  }
  return (
    <Modal
      title={<div className="collection-heading">录音校准</div>}
      className="music-dialog calibration-dialog"
      open={open}
      onCancel={leave}
      afterClose={close}
      centered
      footer={null}
      width="min(31rem,94vw)"
    >
      <div className="take-body">
        <p className="take-empty">
          将一侧耳机靠近麦克风，或使用扬声器，保持周围安静。开始后会打开麦克风，按当前音量播放 6
          个短节拍。请先调到舒适音量。
        </p>
        <p className="take-empty">
          试录约 4 秒，只在内存里比对。校准值仅用于下一次录人声，换设备后请重测。
        </p>
        {!volume && <Alert type="info" showIcon title="演奏室已静音，请先调高音量。" />}
        {phase && <Alert type="info" showIcon title={phase} />}
        {error && <Alert type="warning" showIcon title={error} />}
        {result && (
          <div className="wave-details" role="status">
            <strong>
              {result.offsetMs
                ? '建议将人声提前 ' + Math.abs(result.offsetMs) + ' ms'
                : '人声位置无需调整'}
            </strong>
            <span>
              匹配 {result.matches} / 6 拍 · 波动 {result.spreadMs.toFixed(1)} ms
            </span>
            <span>仅修正录音时间，录完后仍可手动对齐。</span>
          </div>
        )}
        <Flex justify="end" gap={8} wrap>
          <Button onClick={leave}>{phase ? '停止校准' : '返回'}</Button>
          {!phase && (
            <Button
              onClick={() => void begin()}
              disabled={!volume}
              type={result ? 'default' : 'primary'}
            >
              {result ? '重新校准' : '开始校准'}
            </Button>
          )}
          {result && !phase && (
            <Button
              type="primary"
              onClick={() => {
                apply(result)
                leave()
              }}
            >
              本次使用
            </Button>
          )}
        </Flex>
      </div>
    </Modal>
  )
}
