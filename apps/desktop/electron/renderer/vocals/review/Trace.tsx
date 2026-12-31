import { useEffect, useRef, useState } from 'react'
import { Button, Flex } from 'antd'
import { DownloadOutlined, LineChartOutlined } from '@ant-design/icons'
import { aggregate, compareFrames, type Check, type Evidence } from '../analysis/evidence'
import type { Session } from './input'
import type { Pitch } from '../analysis/pitch'
import { runTrace } from '../workers/runTrace'

const labels = {
  close: '两路接近',
  different: '两路有差异',
  octave: '两路相差约八度',
  unknown: '稳定信息不足',
}
function download(check: Check) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([aggregate(check.summary)], { type: 'application/json' }))
  a.download = '音芽音高核对.json'
  try {
    a.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
}

function Plot({ row, pitch }: { row: Evidence; pitch: Pitch }) {
  const base = pitch.key * 100
  const all = [pitch.measured, ...row.values].filter(Boolean)
  const range = Math.max(100, ...all.map((v) => Math.abs(v - base)))
  const y = (v: number) => 33 - (28 * (v - base)) / range
  const cell = 463 / Math.max(1, row.values.length)
  let path = ''
  row.values.forEach((v, i) => {
    if (v) path += 'M' + (116 + i * cell) + ' ' + y(v) + 'h' + Math.max(1, cell)
  })
  const verdict = row.offset ? '两路接近，均偏离原键至少 140 音分' : labels[row.verdict]
  return (
    <>
      <svg
        role="img"
        aria-label={
          '人声音高随时间变化，' + verdict + '，有效帧 ' + row.usable + ' / ' + row.values.length
        }
        viewBox="0 0 596 68"
      >
        <text x={0} y={16} fill="#2e6548">
          人声轨迹
        </text>
        <text x={0} y={37} fill="#635d54">
          原键
        </text>
        <text x={0} y={58} fill="#ab4e20">
          原生估计
        </text>
        <path d="M72 12h23" stroke="#2e6548" strokeWidth={3} />
        <path d="M72 33h23M116 33H579" stroke="#88837a" strokeWidth={1.2} />
        <path d="M72 54h23" stroke="#ab4e20" strokeWidth={1.6} strokeDasharray="4 3" />
        {!!pitch.measured && (
          <path
            d={'M116 ' + y(pitch.measured) + 'H579'}
            stroke="#ab4e20"
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        )}
        <path d={path} stroke="#2e6548" strokeWidth={3.2} />
      </svg>
      <div className="vocal-conclusion">
        <strong>{verdict}</strong>
        <span>
          本音有效帧 {row.usable}/{row.values.length} · 纵轴 ±{range} 音分
        </span>
      </div>
    </>
  )
}

type Props = { session: Session; pitch?: Pitch; jump: (i: number) => void; open: boolean }
export function Trace({ session, pitch, jump, open }: Props) {
  const [check, setCheck] = useState<Check>()
  const [issue, setIssue] = useState(false)
  const [pending, setPending] = useState(false)
  const [expanded, setExpanded] = useState(true)
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [open, session])
  async function load() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setIssue(false)
    try {
      const frames = await runTrace(session.voice, controller.signal)
      controller.signal.throwIfAborted()
      const items = session.items.filter((item): item is Pitch => item.kind === 'pitch')
      setCheck(compareFrames(frames, session.notes, items))
    } catch {
      if (!controller.signal.aborted) setIssue(true)
    } finally {
      request.current = undefined
      setPending(false)
    }
  }
  const next = check?.different.find((n) => n > (pitch?.index ?? -1)) ?? check?.different[0]
  const offset = check?.offsets.find((n) => n > (pitch?.index ?? -1)) ?? check?.offsets[0]
  const summary = check?.summary
  return (
    <Flex vertical gap={8} className="vocal-trace">
      <Flex align="center" gap={10} wrap>
        {check ? (
          <Button size="small" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
            {expanded ? '收起轨迹' : '展开轨迹'}
          </Button>
        ) : pending ? (
          <Button size="small" onClick={() => request.current?.abort()}>
            取消核对
          </Button>
        ) : (
          <Button size="small" icon={<LineChartOutlined aria-hidden />} onClick={() => void load()}>
            {issue ? '重新核对' : '核对音高轨迹'}
          </Button>
        )}
        {summary && check ? (
          <>
            <span>
              分歧 {check.different.length} 处，含八度 {summary.octave} 处
            </span>
            {next !== undefined && (
              <Button size="small" onClick={() => jump(next)}>
                下一处分歧
              </Button>
            )}
            {offset !== undefined && (
              <Button size="small" aria-label="下一处共同偏移" onClick={() => jump(offset)}>
                共同偏移 {summary.offset} 处
              </Button>
            )}
            <Button
              size="small"
              icon={<DownloadOutlined aria-hidden />}
              onClick={() => download(check)}
            >
              导出匿名统计
            </Button>
          </>
        ) : (
          <span>
            {issue
              ? '轨迹不可用，仍可复听原谱。'
              : pending
                ? '正在核对整条人声…'
                : '在本机用 SwiftF0 交叉核对，不改动建议。'}
          </span>
        )}
      </Flex>
      {check && expanded && (
        <div className="vocal-trace-body">
          {pitch && <Plot pitch={pitch} row={check.rows[pitch.index]!} />}
          <div>
            整曲有效帧 {check.summary.usable}/{check.summary.frames} · 两路接近{' '}
            {check.summary.close} 音 · 信息不足 {check.summary.unknown} 音
          </div>
        </div>
      )}
    </Flex>
  )
}
