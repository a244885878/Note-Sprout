import { useLayoutEffect, useState } from 'react'
import { Alert, Button, Flex, InputNumber, Modal, Slider } from 'antd'
import { aligned, driftLimit } from '../../../host/takes/mix/alignment'
import type { Alignment, TakeAPI, Work, Balance } from '../../../host/takes/model'
import { useReplay } from './replay'
import { elapsed } from './time'

type Props = {
  api: TakeAPI
  work: Work
  mix: Balance
  volume: number
  apply: (value: Alignment) => void
  close: () => void
}
export default function AlignmentDialog({ api, work, mix, volume, apply, close }: Props) {
  const [open, show] = useState(false)
  useLayoutEffect(() => show(true), [])
  const player = useReplay(api, { ...work, mix }, volume)
  const current = player.alignment
  const disabled = !volume || !mix.levels[2]
  const limit = driftLimit(work.frames)
  const options: [keyof Alignment, string, number][] = [
    ['offsetMs', '整体偏移', 500],
    ['driftMs', '末尾微调', limit],
  ]
  function leave() {
    player.pause()
    show(false)
  }
  return (
    <Modal
      title={<div className="collection-heading">人声对齐</div>}
      className="music-dialog alignment-dialog"
      open={open}
      onCancel={leave}
      afterClose={close}
      centered
      footer={null}
      width="min(34rem,94vw)"
    >
      <div className="take-body">
        <p className="take-empty">
          人声慢了就往左调，快了就往右调。先听开头，再调结尾。超出录音起止时间的人声会在试听和导出时裁掉。
        </p>
        {options.map(([key, label, max]) => {
          const update = (n: number | null) => {
            if (n !== null && Number.isFinite(n))
              player.adjust({ ...current, [key]: Math.max(-max, Math.min(max, Math.round(n))) })
          }
          return (
            <div className="alignment-field" key={key}>
              <strong>{label}</strong>
              <Slider
                ariaLabelForHandle={label}
                disabled={!max}
                min={-max}
                max={max || 1}
                value={current[key]}
                tooltip={{ open: false }}
                onChange={update}
              />
              <InputNumber
                aria-label={label + '毫秒'}
                size="small"
                disabled={!max}
                min={-max}
                max={max}
                precision={0}
                value={current[key]}
                onChange={update}
                suffix="ms"
              />
            </div>
          )
        })}
        <div className="alignment-summary">
          <span>
            起点 {current.offsetMs} ms · 结尾 {current.offsetMs + current.driftMs} ms
          </span>
          <Button type="link" size="small" onClick={() => player.adjust(aligned)}>
            恢复原位
          </Button>
        </div>
        <div className="take-transport">
          <Button size="small" disabled={disabled} onClick={player.toggle}>
            {player.playing ? '暂停试听' : '对齐试听'}
          </Button>
          <Slider
            ariaLabelForHandle="对齐试听进度"
            max={player.duration}
            step={0.01}
            tooltip={{ formatter: (v) => elapsed(v ?? 0) }}
            value={player.position}
            onChange={player.move}
          />
          <span>
            {elapsed(player.position)} / {elapsed(player.duration)}
          </span>
        </div>
        <Flex gap={8}>
          <Button size="small" disabled={disabled} onClick={() => void player.resume(0)}>
            听开头
          </Button>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => void player.resume(Math.max(0, player.duration - 6))}
          >
            听最后 6 秒
          </Button>
        </Flex>
        {disabled && <Alert type="info" showIcon title="请先调高演奏室音量和人声回放音量。" />}
        {player.error && (
          <Alert type="error" showIcon title="对齐试听失败，请检查原始录音后重试。" />
        )}
        <Flex gap={8} justify="end" align="center">
          <Button onClick={leave}>取消</Button>
          <Button
            type="primary"
            onClick={() => {
              apply(current)
              leave()
            }}
          >
            应用对齐
          </Button>
        </Flex>
      </div>
    </Modal>
  )
}
