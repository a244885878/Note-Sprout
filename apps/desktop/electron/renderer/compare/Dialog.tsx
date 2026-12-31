import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, InputNumber, Modal, Segmented, Select, Slider } from 'antd'
import { SwapOutlined } from '@ant-design/icons'
import type { Song } from '../../../src/library/catalog/catalog'
import { PreviewSettings, useCollection } from '../../../src/collection/store/context'
import { activateShape, selectedShape, phrasePlan, nextFocus } from '../playback/performance'
import { studio } from '../playback/audio'
import { prepareWhole } from './playback/whole'
import { loadBacking, prepareClip, type Clip } from './playback/render'
import { scoreRange, stamp } from './listening/plan'
import {
  experiments,
  isPerformance,
  performanceHelp,
  withSamples,
  descriptions,
  keyLabel,
  keyHelp,
  isPedal,
  depths,
  groupedSubjects,
  type Playing,
  type Subject,
} from './listening/subjects'
import { defaultKey, keyName, repeatOptions, trialKeys, type Bank } from '../samples/bank'
import { ImportSamples } from '../samples/Import'
import { install } from '../samples/trial'
import { ClipError } from './listening/levels'
import { Listening } from './Listening'
import { Results, type Entry } from './Journal'
import { numberSources, result } from './listening/results'
import './Dialog.scss'

let session: Playing = 'original'

export default function Dialog({ current, close }: { current: Song; close: () => void }) {
  const { entries } = useCollection()
  const { volume } = useContext(PreviewSettings)
  const [songNumber] = useState(numberSources)
  const [bankNumber] = useState(numberSources)
  const [rows, setRows] = useState<Entry[]>([])
  // 懒加载的首次渲染可能被 React 放弃。挂载后再打开，避免未提交的
  // Portal 在键盘弹窗栈中占位，导致返回曲库后 Esc 无响应。
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const [song, setSong] = useState(current)
  const { limit, duration } = scoreRange(song)
  const [start, setStart] = useState(() => scoreRange(current).initial)
  const [whole, setWhole] = useState(false)
  const [focus, setFocus] = useState<number>()
  const [clip, setClip] = useState<Clip>()
  const [issue, setIssue] = useState('')
  const [revision, retry] = useState(0)
  const [pending, setPending] = useState(true)
  const [piano, setPiano] = useState<Subject>('original')
  const [notes, setNotes] = useState<Bank>()
  const [releases, setReleases] = useState<Bank>()
  const local = withSamples(piano)
  const rotate = piano === 'rotate'
  const keyUp = piano === 'keyUp'
  const bank = keyUp ? releases : notes
  const keys = bank && local ? trialKeys(bank, rotate, keyUp) : []
  const ready = !local || keys.length > 0
  const testLabel = keyLabel(piano)
  const [key, setKey] = useState<number>()
  const [touch, setTouch] = useState<number>()
  const options = rotate && bank && key !== undefined ? repeatOptions(bank, key) : []
  const repeat = options.find((item) => item.value === touch)?.value ?? options[0]?.value
  const [currentPiano, setCurrentPiano] = useState<Playing>(session)
  const installed = useRef<Bank | undefined>(undefined)
  const transfer = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      transfer.current?.abort()
    },
    [open, bank],
  )
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function change(name: Playing) {
    const api = studio()
    if (!api || busy) return
    const task = new AbortController()
    transfer.current = task
    setBusy(true)
    setFailed(false)
    try {
      if (isPerformance(name) && !clip?.shape) throw new Error()
      const ok = withSamples(name)
        ? bank && (await install(api, bank, task.signal, name))
        : await api.setPiano(isPerformance(name) ? 'original' : name)
      if (!ok) throw new Error()
      installed.current = withSamples(name) ? bank : undefined
      activateShape(isPerformance(name) ? clip?.shape : undefined)
      session = name
      setCurrentPiano(name)
    } catch {
      if (!task.signal.aborted) setFailed(true)
    } finally {
      transfer.current = undefined
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!open || !ready) return
    const request = new AbortController()
    const prepare = async () => {
      let shape
      if (isPerformance(piano)) {
        const api = studio()
        if (!api) throw new ClipError('请在桌面端试听。')
        shape = await phrasePlan(song, api.phrasing, piano)
        request.signal.throwIfAborted()
        if (!whole) setFocus(nextFocus(shape, start, limit))
        if (piano === 'phrasePedal' && shape.tails && !shape.tails.some(Boolean))
          throw new ClipError('这首谱没有适合加踏板的位置，请换一首曲子。')
        if (whole)
          return prepareWhole(
            api,
            song,
            shape,
            await loadBacking(song, request.signal),
            request.signal,
          )
      }
      return prepareClip(song, start, request.signal, piano, key, bank, repeat, shape)
    }
    const launch = setTimeout(() => {
      void prepare()
        .then((next) => {
          if (!request.signal.aborted) {
            setClip(next)
            setPending(false)
          }
        })
        .catch((e) => {
          if (!request.signal.aborted) {
            setIssue(e instanceof ClipError ? e.message : '对照准备失败，请重试或换一首曲子。')
            setPending(false)
          }
        })
    }, 180)
    return () => {
      clearTimeout(launch)
      request.abort()
    }
  }, [song, start, open, revision, piano, key, bank, ready, repeat, limit, whole])
  function update(next: Song, time: number, setting = piano, held: number | null = key ?? null) {
    if (next === song && time === start && setting === piano && held === (key ?? null) && !issue)
      return
    setFocus(undefined)
    setClip(undefined)
    setIssue('')
    setPending(true)
    setSong(next)
    setStart(time)
    if (setting !== piano || key !== held) setTouch(undefined)
    if (!isPerformance(setting)) setWhole(false)
    setPiano(setting)
    setKey(held ?? undefined)
    retry((n) => n + 1)
  }
  return (
    <Modal
      className="music-dialog comparison"
      centered
      open={open}
      afterClose={close}
      onCancel={() => setOpen(false)}
      footer={null}
      width="min(42rem, 94vw)"
      title={
        <div className="collection-heading">
          <SwapOutlined aria-hidden />
          钢琴对照
        </div>
      }
    >
      <div className="comparison-body">
        <Flex gap={12} align="center" justify="space-between" wrap>
          <label>
            对照项目
            <Select
              aria-label="对照项目"
              virtual={false}
              showSearch={{ optionFilterProp: 'label' }}
              listHeight={Math.min(425, window.innerHeight * 0.48)}
              popupMatchSelectWidth={215}
              className="comparison-subject"
              value={isPedal(piano) ? 'pedal50' : piano}
              options={groupedSubjects}
              onChange={(value: Subject) => {
                const keepScore = withSamples(value) && local && key === undefined
                const selected =
                  value === 'keyUp' ? releases : withSamples(value) ? notes : undefined
                const held =
                  value === 'original' || isPerformance(value) || keepScore
                    ? null
                    : defaultKey(selected, value === 'rotate', value === 'keyUp')
                update(song, start, value, held)
              }}
            />
          </label>
          {isPerformance(piano) ? (
            <Segmented
              aria-label="演奏对照长度"
              options={[
                { label: '片段', value: 0 },
                { label: '整曲', value: 1 },
              ]}
              value={Number(whole)}
              onChange={(n) => {
                setFocus(undefined)
                setWhole(!!n)
                setClip(undefined)
                setPending(true)
                setIssue('')
              }}
            />
          ) : piano === 'original' ? (
            <p>两版等响度，顺序随机。</p>
          ) : (
            ready && (
              <Segmented
                aria-label="试听内容"
                options={[testLabel, '曲谱片段']}
                value={key === undefined ? '曲谱片段' : testLabel}
                onChange={(v) =>
                  update(
                    song,
                    start,
                    piano,
                    v === testLabel ? defaultKey(local ? bank : undefined, rotate, keyUp) : null,
                  )
                }
              />
            )
          )}
        </Flex>
        {isPerformance(piano) && (
          <p>
            {performanceHelp[piano]}
            {whole && ' 整曲匹配响度，拖动进度或按句定位。'}
          </p>
        )}
        {isPedal(piano) && (
          <Flex vertical gap={8}>
            <Segmented
              block
              aria-label="踏板深度"
              options={[...depths]}
              value={piano}
              onChange={(value) => update(song, start, value as Subject)}
            />
            <p>一版保持原有收音，另一版按所选深度延音。手弹试用时按住空格。</p>
          </Flex>
        )}
        {local && (
          <ImportSamples
            key={keyUp ? 'up' : 'down'}
            open={open}
            keyUp={keyUp}
            rotate={rotate}
            bank={bank}
            disabled={busy}
            onChange={(next) => {
              if (!next && installed.current === bank && withSamples(currentPiano))
                void change('original')
              if (installed.current === bank) installed.current = undefined
              setClip(undefined)
              setIssue('')
              setPending(true)
              if (keyUp) setReleases(next)
              else setNotes(next)
              setTouch(undefined)
              setKey(defaultKey(next, rotate, keyUp))
            }}
          />
        )}
        {local && bank && !ready && (
          <Alert
            type="info"
            showIcon
            title={
              rotate
                ? '这套录音没有同档多次实录。请选择同一琴键同一力度的 r1、r2 等录音。'
                : '这套录音没有多档力度。请选择不同力度的录音，或切到「同键轮换」。'
            }
          />
        )}
        {ready &&
          (key !== undefined ? (
            <Flex gap={12} align="center" wrap>
              <label>
                音高
                <Select
                  aria-label="试键音高"
                  virtual={false}
                  className="comparison-subject"
                  value={key}
                  options={
                    local && bank
                      ? keys.map((value) => ({ label: keyName(value), value }))
                      : [
                          { label: '低音 A2', value: 45 },
                          { label: '中音 A3', value: 57 },
                          { label: '中音 A4', value: 69 },
                          { label: '高音 A5', value: 81 },
                        ]
                  }
                  onChange={(value) => update(song, start, piano, value)}
                />
              </label>
              {rotate ? (
                <label>
                  力度
                  <Select
                    className="comparison-subject"
                    aria-label="连击力度"
                    value={repeat}
                    options={options}
                    onChange={(v) => {
                      setClip(undefined)
                      setIssue('')
                      setPending(true)
                      setTouch(v)
                    }}
                  />
                </label>
              ) : (
                <p>{keyHelp(piano)}</p>
              )}
            </Flex>
          ) : (
            <>
              <Flex gap={12} align="center" wrap>
                <Select
                  showSearch={{ optionFilterProp: 'label' }}
                  aria-label="对照曲目"
                  className="comparison-song"
                  value={entries.find((e) => e.song === song)?.id ?? song.title}
                  options={entries.map((e) => ({ value: e.id, label: e.song.title }))}
                  onChange={(key) => {
                    const next = entries.find((e) => e.id === key)?.song
                    if (next) update(next, scoreRange(next).initial)
                  }}
                />
                {!whole && (
                  <label>
                    起点{' '}
                    <InputNumber
                      aria-label="起点秒数"
                      suffix="秒"
                      disabled={!limit}
                      min={0}
                      max={limit}
                      precision={0}
                      value={start}
                      onChange={(n) => {
                        if (n !== null) update(song, Math.max(0, Math.min(limit, Math.round(n))))
                      }}
                    />
                  </label>
                )}
                {focus !== undefined && (
                  <Button
                    aria-label={piano === 'phrasePedal' ? '下一处踏板' : '下一处转段'}
                    onClick={() => update(song, focus)}
                  >
                    {piano === 'phrasePedal' ? '下一处踏板' : '下一处转段'}
                  </Button>
                )}
              </Flex>
              {!whole && limit > 0 && (
                <div className="comparison-range">
                  <span>{stamp(0)}</span>
                  <Slider
                    min={0}
                    max={Math.max(1, limit)}
                    disabled={!limit}
                    value={start}
                    ariaLabelForHandle="片段起点"
                    tooltip={{ formatter: (n) => stamp(n ?? 0) }}
                    onChange={(value) => update(song, value)}
                  />
                  <span>{stamp(limit)}</span>
                </div>
              )}
            </>
          ))}
        {ready && local && (
          <p>
            {descriptions[piano]}
            {rotate && key !== undefined && '同一琴键连击八次。'}
            {clip?.coverage &&
              key === undefined &&
              '实录覆盖 ' +
                clip.coverage.covered +
                ' / ' +
                clip.coverage.total +
                ' 音（含预滚）。' +
                (rotate
                  ? '其中 ' + clip.coverage.alternated + ' 音切换了录音。'
                  : '其余沿用内置钢琴。')}
          </p>
        )}
        {pending && ready && (
          <div className="comparison-loading" role="status">
            {whole
              ? '正在测量两版整曲响度…'
              : '正在准备 ' + (key === undefined ? duration : 6) + ' 秒对照…'}
          </div>
        )}
        {issue && (
          <Alert
            type="warning"
            showIcon
            title={issue}
            action={
              <Button size="small" onClick={() => update(song, start)}>
                重试
              </Button>
            }
          />
        )}
        {clip && (
          <Listening
            clip={clip}
            onRetry={() => {
              setClip(undefined)
              setPending(true)
              retry((n) => n + 1)
            }}
            volume={volume}
            open={open}
            record={(ballot) => {
              const row = result(ballot, clip, {
                song: key === undefined ? songNumber(song) : undefined,
                key,
                layer: rotate && key !== undefined ? repeat : undefined,
                bank: local && bank ? bankNumber(bank) : undefined,
              })
              const title = row.song === undefined ? undefined : song.title
              setRows((prev) => [...prev, { row, title }])
            }}
            trial={{
              current: currentPiano,
              busy,
              change,
              changed: isPerformance(piano)
                ? !song.solo.demo || !selectedShape(song.solo.demo)
                : installed.current !== bank,
            }}
          />
        )}
        <Results rows={rows} clear={() => setRows([])} />
        {failed && <Alert type="error" title="未能切换钢琴，请稍后重试。" />}
        {busy && (
          <Alert
            type="info"
            title="正在切换钢琴，已按下的琴键会正常收尾。"
            action={
              <Button size="small" onClick={() => transfer.current?.abort()}>
                取消切换
              </Button>
            }
          />
        )}
        {currentPiano !== 'original' && (
          <Alert
            type="info"
            title={'演奏室正在试用「' + experiments[currentPiano] + '」，重启后恢复原声。'}
            description={
              isPerformance(currentPiano)
                ? '仅用于所选旋律谱的原调钢琴示范。手弹和其他曲谱保持原样。'
                : isPedal(currentPiano)
                  ? '手弹时按住空格使用所选深度，Shift + 空格全踏。'
                  : undefined
            }
            action={
              <Button size="small" loading={busy} onClick={() => change('original')}>
                恢复原声
              </Button>
            }
          />
        )}
      </div>
    </Modal>
  )
}
