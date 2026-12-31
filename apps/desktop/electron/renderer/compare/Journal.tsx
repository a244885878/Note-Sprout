import { useState } from 'react'
import { Button, Collapse, Flex, InputNumber, Pagination, Popconfirm, Select } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import { keyName } from '../samples/bank'
import { stamp } from './listening/plan'
import { report, summarize, topics, validMarks, type Marks, type Result } from './listening/results'

export function Ratings({ marks, change }: { marks: Marks; change: (next: Marks) => void }) {
  return (
    <Collapse
      className="comparison-scores"
      ghost
      size="small"
      items={[
        {
          key: 'scores',
          label: !validMarks(marks)
            ? '请给两版都打分，或清空评分'
            : marks.a === undefined
              ? '补充评分和关注点（可选）'
              : '自然度评分　A ' + marks.a + ' 分　B ' + marks.b + ' 分',
          children: (
            <Flex wrap align="center" gap={12}>
              {(['a', 'b'] as const).map((v) => (
                <label key={v}>
                  {v.toUpperCase()}
                  <InputNumber
                    aria-label={'版本 ' + v.toUpperCase() + ' 自然度'}
                    value={marks[v] ?? null}
                    min={0}
                    max={10}
                    precision={1}
                    step={0.5}
                    placeholder="0–10"
                    suffix="分"
                    onChange={(n) => change({ ...marks, [v]: n ?? undefined })}
                  />
                </label>
              ))}
              <Select
                aria-label="关注点"
                allowClear
                placeholder="关注点"
                value={marks.focus}
                options={topics.map((value) => ({ value, label: value }))}
                onChange={(focus) => change({ ...marks, focus })}
              />
            </Flex>
          ),
        },
      ]}
    />
  )
}

function download(rows: Result[]) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([report(rows)], { type: 'application/json' }))
  link.download = '音芽钢琴听评.json'
  try {
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
}

export type Entry = { row: Result; title?: string }

function History({ rows, clear }: { rows: Entry[]; clear: () => void }) {
  const [page, setPage] = useState(1)
  const anonymous = rows.map((entry) => entry.row)
  const group = summarize(anonymous)
  const recent = [...rows].reverse().slice((page - 1) * 4, page * 4)
  return (
    <Flex vertical gap={12} className="comparison-history">
      <p>仅保留到关闭钢琴对照。导出文件只含编号、试听设置和选择，不含曲名或音频。</p>
      {group.map((g, i) => (
        <div key={i}>
          <strong>
            {g.subjectName} · {g.kind}
            {g.songs ? ' ' + g.songs + ' 首' : ''} · {g.mix}
            {g.bank && ' · 录音组 ' + g.bank}
          </strong>
          <p>
            {g.reference} {g.referenceWins} 次，{g.candidate} {g.candidateWins} 次，听不出区别{' '}
            {g.ties} 次。
            {g.scored > 0 &&
              '其中 ' +
                g.scored +
                ' 次评分，均分分别为 ' +
                g.referenceMean +
                ' 和 ' +
                g.candidateMean +
                '。'}
          </p>
        </div>
      ))}
      <div className="comparison-history-log">
        {recent.map(({ row: r, title }, i) => (
          <div key={i}>
            <span>
              {r.song !== undefined
                ? '曲目 ' + r.song + '《' + title + '》· ' + stamp(r.start)
                : keyName(r.key!)}
              {r.layer !== undefined && ' · 力度 ' + r.layer}
              {' · ' + r.subjectName + ' · ' + r.mix}
              {r.focus && ' · ' + r.focus}
            </span>
            {r.heardShare && (
              <span>
                整曲模式 · 已听 A {r.heardShare[0]}% / B {r.heardShare[1]}%
              </span>
            )}
            <strong>{r.winner === 'tie' ? '听不出区别' : r[r.winner]}</strong>
          </div>
        ))}
        <Pagination
          size="small"
          hideOnSinglePage
          current={page}
          total={rows.length}
          pageSize={4}
          showSizeChanger={false}
          onChange={setPage}
        />
      </div>
      <Flex gap={8} wrap>
        <Button icon={<DownloadOutlined aria-hidden />} onClick={() => download(anonymous)}>
          导出听评记录
        </Button>
        <Popconfirm
          title="清空本轮听评记录？"
          description="已导出的文件会保留。"
          okText="确认清空"
          cancelText="取消"
          onConfirm={clear}
        >
          <Button type="text">清空记录</Button>
        </Popconfirm>
      </Flex>
    </Flex>
  )
}

export function Results({ rows, clear }: { rows: Entry[]; clear: () => void }) {
  if (!rows.length) return null
  return (
    <Collapse
      className="comparison-log"
      size="small"
      items={[
        {
          key: 'log',
          label: '本轮听评记录（' + rows.length + '）',
          children: <History rows={rows} clear={clear} />,
        },
      ]}
    />
  )
}
