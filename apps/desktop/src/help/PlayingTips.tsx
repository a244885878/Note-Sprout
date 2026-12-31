import { useState } from 'react'
import { Button, Popover } from 'antd'
import {
  ArrowRightOutlined,
  CheckCircleFilled,
  CustomerServiceOutlined,
  QuestionCircleOutlined,
  ReadOutlined,
  SlidersOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import './PlayingTips.scss'

const examples = [
  { label: '依次按', keys: ['Q', 'W', 'E'], result: 'Do Re Mi', together: false },
  { label: '同时按', keys: ['Q', '3', 'T'], result: 'C 小三和弦', together: true },
]

type BandProps = { enabled: boolean; recorded: boolean; instrumental?: boolean }

export function BandTip({ enabled, recorded, instrumental }: BandProps) {
  return (
    <div className="band-help">
      <h2>
        <CustomerServiceOutlined aria-hidden="true" />
        乐队伴奏
      </h2>
      <div className="band-options">
        {[true, false].map((on) => (
          <div key={String(on)} aria-current={enabled === on}>
            <strong>{on ? '开启' : '关闭'}</strong>
            <b>{on ? '主旋律' : '弹唱伴奏'}</b>
            {enabled === on && <CheckCircleFilled aria-label="当前设置" />}
            <p>
              {on
                ? recorded
                  ? instrumental
                    ? '你弹主奏，原录音中其他乐器为你伴奏。'
                    : '你弹人声旋律，伴奏来自原曲分轨。'
                  : '你弹旋律，乐队负责节奏与和声。'
                : import.meta.env.MODE === 'desktop'
                  ? '你边弹和弦边唱。可在「弹唱编配」单独启用和弦、低音与节奏。'
                  : '你边弹和弦边唱，乐队不再伴奏。'}
            </p>
          </div>
        ))}
      </div>
      <p className="tip-footnote">切换后回到新谱的第一小节，正式演奏会重新倒数四拍。</p>
    </div>
  )
}

export function BandHelp({ enabled, recorded, instrumental }: BandProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      placement="top"
      classNames={{ root: 'playing-tip', container: 'tip-panel' }}
      open={open}
      onOpenChange={setOpen}
      content={<BandTip enabled={enabled} recorded={recorded} instrumental={instrumental} />}
    >
      <Button
        type="text"
        className="band-info"
        icon={<QuestionCircleOutlined aria-hidden="true" />}
        aria-label="乐队伴奏说明"
        aria-expanded={open}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
        }}
      />
    </Popover>
  )
}

export function PlayingTip({ pressedKeys }: { pressedKeys: string[] }) {
  return (
    <div className="playing-help">
      <h2>
        <SoundOutlined />
        试试这几个键
      </h2>
      <div className="key-examples">
        {examples.map(({ label, keys, result, together }) => (
          <div className="key-example" key={label}>
            <strong>{label}</strong>
            <span className="example-keys" dir="ltr">
              {keys.map((key, index) => (
                <span key={key}>
                  {index > 0 && (
                    <span className="key-joiner" aria-hidden="true">
                      {together ? '+' : <ArrowRightOutlined />}
                    </span>
                  )}
                  <kbd data-black={key === '3'} data-held={pressedKeys.includes(key)}>
                    {key}
                  </kbd>
                </span>
              ))}
            </span>
            <span>{result}</span>
          </div>
        ))}
      </div>
      <p className="free-play">
        <strong>自由弹奏</strong>直接按键就能弹，鼠标和触屏可弹全部 88 键。
      </p>
      <div className="octave-keys">
        <span>
          <kbd>1</kbd>降八度
        </span>
        <span>
          <kbd>4</kbd>还原音区
        </span>
        <span>
          <kbd>8</kbd>升八度
        </span>
      </div>
      <h2>
        <ReadOutlined />
        跟着曲谱弹
      </h2>
      <dl>
        <dt>选起点</dt>
        <dd>点音符选起点，点「回到开头」重置。</dd>
        <dt>全曲移调</dt>
        <dd>
          曲名下的 − 和 ＋
          每次调一个半音，点中间恢复原调。键盘映射两侧的箭头可连续升降八度，播放示范时也能调。超出琴面的音会移回最近的八度。
        </dd>
        <dt>跟谱练习</dt>
        <dd>按住亮键，进度条满就松手。单排练习时，点「双排」旁的展开按钮可查看全部 88 键。</dd>
        <dt>正式演奏</dt>
        <dd>倒数四拍后开始，弹错或漏弹都能继续。</dd>
      </dl>
      <p className="tip-footnote">
        在「速度」里选半速，打开「自动力度」跟着弹。
        <br />
        演奏时自动换区和翻页，示范和演奏都能暂停、继续。
      </p>
    </div>
  )
}

export function DynamicsTip({ enabled }: { enabled: boolean }) {
  return (
    <div className="dynamics-help">
      <h2>
        <SlidersOutlined />
        自动力度
      </h2>
      <p>选音试弹、跟谱练习或正式演奏时，你来决定何时按下、何时松手。</p>
      <div className="dynamics-options">
        {[true, false].map((on) => (
          <div key={String(on)} aria-current={enabled === on}>
            <span className="strength-bars" aria-hidden="true">
              {(on ? [6, 12, 9, 19, 13] : [11, 11, 11, 11, 11]).map((height, i) => (
                <i key={i} style={{ height }} />
              ))}
            </span>
            <strong>{on ? '开启' : '关闭'}</strong>
            <span>{on ? '随谱调节轻重，管弦长音跟随滑音' : '每次按键的力度都一样'}</span>
            {enabled === on && <CheckCircleFilled aria-label="当前设置" />}
          </div>
        ))}
      </div>
      <p className="tip-footnote">自由弹奏用固定力度，示范始终按原谱播放。</p>
    </div>
  )
}
