import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Modal, Select, Slider, Checkbox } from 'antd'
import type { Calibration } from '../../media/calibrate'
import { studio } from '../../playback/audio'
import CalibrationDialog from './CalibrationDialog'
import AlignmentDialog from './AlignmentDialog'
import ExportDialog from './ExportDialog'
import {
  DownloadOutlined,
  DeleteOutlined,
  PauseOutlined,
  CaretRightOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import type { TakeAPI, Work } from '../../../host/takes/model'
import { elapsed, size } from './time'
import { useReplay } from './replay'
import './Dialog.scss'

const date = (time: number) =>
  time ? new Date(time).toLocaleString('zh-CN', { hour12: false }) : ''
const messages = {
  saved: '',
  interrupted: '录音中断，已保留中断前的部分。',
  storage: '写入中断，仅保留完整片段。请检查磁盘空间。',
  recovered: '这次录音没有正常结束，已恢复可用片段。',
  overflow: '保存速度不足，已保留中断前的部分。',
  damaged: '无法读取这份录音，请检查本机文件。',
}
type Props = {
  api: TakeAPI
  volume: number
  begin: (voice: boolean, signal: AbortSignal, calibration?: Calibration) => Promise<boolean>
  close: () => void
}
export default function Dialog({ api, volume, begin, close }: Props) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const startButton = useRef<HTMLButtonElement>(null)
  const [ask, holder] = Modal.useModal()
  const [list, setList] = useState<Work[]>()
  const [id, select] = useState<string>()
  const [error, report] = useState('')
  const [aligning, align] = useState(false)
  const [saving, savingMix] = useState(false)
  const [mixError, failedMix] = useState(false)
  const [exporting, exportMix] = useState(false)
  const [calibrating, test] = useState(false)
  const [calibration, apply] = useState<Calibration>()
  useEffect(() => {
    const clear = () => apply(undefined)
    const off = studio()?.onInterrupt(clear)
    navigator.mediaDevices?.addEventListener('devicechange', clear)
    return () => {
      off?.()
      navigator.mediaDevices?.removeEventListener('devicechange', clear)
    }
  }, [])
  const [voice, setVoice] = useState(false)
  const request = useRef<AbortController | null>(null)
  const [starting, setStarting] = useState(false)
  const current = list?.find((w) => w.id === id) ?? list?.[0]
  const player = useReplay(api, current, volume)
  useEffect(() => failedMix(false), [current?.id])
  async function saveMix() {
    if (!current || saving) return
    const mix = { levels: player.levels, alignment: player.alignment }
    savingMix(true)
    failedMix(false)
    try {
      const ok = await api.saveMix({ id: current.id, ...mix })
      if (!ok) throw Error()
      setList((rows) =>
        rows?.map((w) => (w.id === current.id ? { ...w, mix, invalidMix: false } : w)),
      )
    } catch {
      failedMix(true)
    } finally {
      savingMix(false)
    }
  }
  async function refresh() {
    try {
      const rows = await api.list()
      if (!rows) throw Error()
      setList(rows)
      report('')
    } catch {
      report('读取失败，请检查本机作品目录。')
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  function leave() {
    request.current?.abort()
    player.pause()
    setOpen(false)
  }
  async function record() {
    player.pause()
    const controller = new AbortController()
    request.current = controller
    setStarting(true)
    report('')
    try {
      const ok = await begin(voice, controller.signal, voice ? calibration : undefined)
      if (ok) setOpen(false)
      else report('未能开始录音，请检查输出设备和可用空间后重试。')
    } catch {
      if (controller.signal.aborted) return
      if (voice) {
        report('麦克风不可用或未获授权，已切回仅录演奏。可检查系统权限后重试。')
        setVoice(false)
        apply(undefined)
      } else report('录音未能开始，请重试。')
    } finally {
      request.current = null
      setStarting(false)
    }
  }
  function remove(work: Work) {
    player.pause()
    let removed = false
    ask.confirm({
      afterClose() {
        if (removed) startButton.current?.focus({ preventScroll: true })
      },
      title: '删除这次录音？',
      content:
        '将从本机删除「' + work.name + '」' + date(work.date) + ' 的分轨和演奏记录，曲谱会保留。',
      centered: true,
      okText: '删除录音',
      okButtonProps: { danger: true },
      cancelText: '取消',
      async onOk() {
        const ok = await api.remove(work.id).catch(() => false)
        if (!ok) {
          report('删除失败，请检查文件是否正在使用。')
          return
        }
        removed = true
        setList((rows) => rows?.filter((w) => w.id !== work.id))
        report('')
      },
    })
  }
  return (
    <Modal
      className="music-dialog take-dialog"
      title={<div className="collection-heading">录音与作品</div>}
      centered
      open={open}
      afterClose={close}
      onCancel={leave}
      footer={null}
      width="min(40rem,94vw)"
    >
      {holder}
      {calibrating && <CalibrationDialog volume={volume} apply={apply} close={() => test(false)} />}
      {aligning && current && (
        <AlignmentDialog
          api={api}
          work={current}
          volume={volume}
          mix={{ levels: player.levels, alignment: player.alignment }}
          apply={player.adjust}
          close={() => align(false)}
        />
      )}
      {exporting && current && (
        <ExportDialog
          api={api}
          work={current}
          levels={player.levels}
          alignment={player.alignment}
          close={() => exportMix(false)}
        />
      )}
      <div className="take-body">
        <div className="take-intro">
          <div>
            <strong>录下演奏</strong>
            <p>
              {voice
                ? '开始时请求麦克风。建议戴耳机，人声只保存在本机。'
                : '乐器和伴奏分轨保存到本机，无需开麦。'}
            </p>
            <Checkbox
              checked={voice}
              disabled={starting}
              onChange={(e) => {
                apply(undefined)
                setVoice(e.target.checked)
                report('')
              }}
            >
              同时录人声
            </Checkbox>
            {voice && (
              <Button
                type="link"
                size="small"
                aria-label="录音校准"
                disabled={starting}
                onClick={() => {
                  player.pause()
                  test(true)
                }}
              >
                {calibration ? '提前 ' + Math.abs(calibration.offsetMs) + ' ms' : '录音校准'}
              </Button>
            )}
            {voice && calibration && (
              <Button size="small" type="text" disabled={starting} onClick={() => apply(undefined)}>
                取消校准
              </Button>
            )}
          </div>
          <Button
            type="primary"
            ref={startButton}
            icon={<span aria-hidden className="take-dot" />}
            loading={starting}
            onClick={() => void record()}
          >
            {starting && voice ? '正在打开麦克风…' : '开始录音'}
          </Button>
        </div>
        {error && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button size="small" onClick={() => void refresh()}>
                重新读取
              </Button>
            }
          />
        )}
        <Flex align="center" justify="space-between">
          <strong>本机作品{list ? ' · ' + list.length : ''}</strong>
          {current && (
            <Flex gap={6} align="center">
              <Button
                size="small"
                onClick={() => void saveMix()}
                disabled={!player.dirty || starting || !current.frames}
                loading={saving}
                aria-label="保存混音"
              >
                {!player.dirty && current.mix ? '混音已保存' : '保存混音'}
              </Button>
              <Button
                size="small"
                aria-label="导出 WAV"
                icon={<DownloadOutlined aria-hidden />}
                disabled={
                  starting || !current.frames || (!current.lead && !current.band && !current.voice)
                }
                onClick={() => {
                  player.pause()
                  exportMix(true)
                }}
              >
                导出 WAV
              </Button>
              <Button
                type="text"
                danger
                aria-label="删除这次录音"
                icon={<DeleteOutlined />}
                disabled={starting || saving}
                onClick={() => remove(current)}
              >
                删除
              </Button>
            </Flex>
          )}
        </Flex>
        {!current ? (
          <p className="take-empty">
            {list
              ? '开始录音后回到演奏室，点顶部的停止键保存。'
              : error
                ? '作品暂时无法读取。'
                : '正在读取作品…'}
          </p>
        ) : (
          <>
            <Select
              aria-label="选择录音作品"
              value={current.id}
              onChange={select}
              disabled={starting || saving}
              options={list?.map((w) => ({ value: w.id, label: w.name + ' · ' + date(w.date) }))}
            />
            <div className="take-summary">
              <span>{size(current.bytes)}</span>
              <span>按键 {current.keys}</span>
              <span>踏板 {current.pedals}</span>
              <span>暂停 {current.pauses}</span>
              <span>变速 {current.speeds}</span>
              {current.voice && (
                <Button
                  size="small"
                  aria-label="人声对齐"
                  disabled={starting || saving}
                  onClick={() => {
                    player.pause()
                    align(true)
                  }}
                >
                  人声对齐
                  {(player.alignment.offsetMs !== 0 || player.alignment.driftMs !== 0) && ' · 已调'}
                </Button>
              )}
            </div>
            {current.invalidMix && (
              <Alert
                type="warning"
                showIcon
                title="混音设置损坏，已按原始分轨打开。可重新调整并保存。"
              />
            )}
            {mixError && (
              <Alert
                type="error"
                showIcon
                title="混音没能保存。请检查本机空间后重试，原始分轨仍保留。"
              />
            )}
            {current.missingMedia && (
              <Alert showIcon type="warning" title="部分音频未能写入，已保存的片段仍可试听。" />
            )}
            {!!messages[current.reason] && (
              <Alert showIcon type="warning" title={messages[current.reason]} />
            )}
            <div className="take-grid">
              {(current.voiceRate ? ['乐器', '伴奏', '人声'] : ['乐器', '伴奏']).map((name, i) => {
                const available = i === 2 ? current.voice : i ? current.band : current.lead
                const isolated = player.solo === i
                const silent = player.solo >= 0 && !isolated
                return (
                  <div key={name} data-quiet={silent || !available}>
                    <strong>{name}</strong>
                    <Slider
                      ariaLabelForHandle={name + '回放音量'}
                      disabled={!available || silent}
                      value={available ? player.levels[i] : 0}
                      tooltip={{ open: false }}
                      onChange={(v) =>
                        player.setLevels((prev) => prev.map((val, k) => (i === k ? v : val)))
                      }
                    />
                    <span>{available ? player.levels[i] + '%' : '无声'}</span>
                    <Button
                      icon={<SoundOutlined />}
                      type={isolated ? 'primary' : 'default'}
                      size="small"
                      aria-pressed={isolated}
                      aria-label={'单听' + name}
                      disabled={!available}
                      onClick={() => player.select(isolated ? -1 : i)}
                    >
                      {isolated ? '合听' : '单听'}
                    </Button>
                  </div>
                )
              })}
            </div>
            <div className="take-transport">
              <Button
                aria-label={player.playing ? '暂停录音试听' : '播放录音'}
                type="primary"
                shape="circle"
                icon={player.playing ? <PauseOutlined /> : <CaretRightOutlined />}
                disabled={
                  starting ||
                  !volume ||
                  !current.frames ||
                  (!current.lead && !current.band && !current.voice)
                }
                onClick={player.toggle}
              />
              <Slider
                ariaLabelForHandle="录音进度"
                disabled={!player.duration}
                min={0}
                max={player.duration}
                step={0.01}
                value={player.position}
                tooltip={{ formatter: (v) => elapsed(v ?? 0) }}
                onChange={player.move}
              />
              <span>
                {elapsed(player.position)} / {elapsed(player.duration)}
              </span>
            </div>
            {!volume && (
              <Alert
                type="info"
                title="演奏室已静音。恢复音量后再试听，录音仍可正常进行。"
                showIcon
              />
            )}
            {player.error && (
              <Alert type="error" title="无法播放这段录音。请检查文件或选择另一段重试。" showIcon />
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
