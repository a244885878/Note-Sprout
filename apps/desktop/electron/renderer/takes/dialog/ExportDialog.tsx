import { useEffect, useLayoutEffect, useState } from 'react'
import { Alert, Button, Flex, Modal, Progress } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import type { ExportResult, Work, TakeAPI, Alignment } from '../../../host/takes/model'
import { elapsed, size } from './time'
type Props = { api: TakeAPI; work: Work; levels: number[]; alignment: Alignment; close: () => void }

export default function ExportDialog({ api, work, levels, alignment, close }: Props) {
  const [open, show] = useState(false)
  useLayoutEffect(() => show(true), [])
  const [percent, update] = useState(0)
  const [saving, busy] = useState(false)
  const [result, set] = useState<ExportResult>()
  useEffect(() => api.onProgress(update), [api])
  const selected = [work.lead, work.band, work.voice].map((yes, i) => (yes ? levels[i]! : 0))
  const tracks = ['乐器', '伴奏', '人声'].flatMap((label, i) =>
    selected[i] ? [label + ' ' + selected[i] + '%'] : [],
  )
  async function save() {
    update(0)
    set(undefined)
    busy(true)
    try {
      set(await api.saveWave({ id: work.id, levels: selected, alignment }))
    } catch {
      set({ status: 'failed' })
    } finally {
      busy(false)
    }
  }
  function cancel() {
    if (saving) api.cancelWave()
    else show(false)
  }
  const success = result?.status === 'saved'
  return (
    <Modal
      className="music-dialog wave-dialog"
      centered
      open={open}
      afterClose={close}
      onCancel={cancel}
      title={<div className="collection-heading">导出混音</div>}
      footer={null}
      width="min(32rem,92vw)"
    >
      <div className="take-body">
        <strong className="wave-name">{work.name}</strong>
        <div className="wave-details">
          <strong>WAV · 44.1 kHz · 16 位 · 双声道</strong>
          <span>
            {elapsed(work.frames / 48000)} · 约{' '}
            {size(44 + Math.round((work.frames * 147) / 160) * 4)}
          </span>
          <span>{tracks.join('　') || '没有可导出的声部'}</span>
          {!!selected[2] && (alignment.offsetMs !== 0 || alignment.driftMs !== 0) && (
            <span>
              人声起点 {alignment.offsetMs} ms · 末尾另调 {alignment.driftMs} ms
            </span>
          )}
        </div>
        <p className="take-empty">
          按当前滑杆混合并保护峰值。单听和演奏室音量只影响试听。源分轨为 48 kHz 浮点
          PCM，转存无法恢复有损音源丢失的细节。
        </p>
        {(work.reason !== 'saved' || work.missingMedia) && (
          <Alert type="warning" showIcon title="这段录音有中断，导出会保留现有片段。" />
        )}
        {saving && (
          <div>
            <span>{percent < 50 ? '正在检查峰值' : '正在写入音频'}</span>
            <Progress percent={percent} />
          </div>
        )}
        {success ? (
          <Alert
            type="success"
            showIcon
            title="WAV 已保存"
            description={
              size(result.info.bytes) +
              ' · ' +
              (result.info.gain < 1
                ? '整段降低 ' + (-20 * Math.log10(result.info.gain)).toFixed(1) + ' dB 保护峰值'
                : '保留当前混音电平')
            }
          />
        ) : (
          result && (
            <Alert
              showIcon
              type={result.status === 'cancelled' ? 'info' : 'warning'}
              title={
                result.status === 'cancelled'
                  ? '已取消导出，原始分轨仍保留。'
                  : result.status === 'silent'
                    ? '混音没有可听声音，请返回调高音量。'
                    : result.status === 'storage'
                      ? '空间不足，请另选保存位置。'
                      : '未能保存，请检查原录音和保存位置后重试。'
              }
            />
          )
        )}
        <Flex justify="end" gap={10}>
          <Button onClick={cancel}>{saving ? '取消导出' : success ? '完成' : '返回'}</Button>
          {!success && (
            <Button
              type="primary"
              disabled={!tracks.length}
              loading={saving}
              onClick={() => void save()}
              aria-label="保存 WAV"
              icon={<DownloadOutlined aria-hidden />}
            >
              保存 WAV
            </Button>
          )}
        </Flex>
      </div>
    </Modal>
  )
}
