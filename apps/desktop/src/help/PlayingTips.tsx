import {
  ArrowRightOutlined,
  CheckCircleFilled,
  ReadOutlined,
  SlidersOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import './tips.css'

const examples = [
  { label: '依次按', keys: ['Q', 'W', 'E'], result: 'Do Re Mi', together: false },
  { label: '同时按', keys: ['Q', '3', 'T'], result: 'C 小三和弦', together: true },
]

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
        <dt>跟谱练习</dt>
        <dd>按住亮键，进度条满就松手。弹错可重试。</dd>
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
            <span>{on ? '跟着提示弹，轻重随曲谱变化' : '每次按键的力度都一样'}</span>
            {enabled === on && <CheckCircleFilled aria-label="当前设置" />}
          </div>
        ))}
      </div>
      <p className="tip-footnote">自由弹奏用固定力度，示范始终按原谱播放。</p>
    </div>
  )
}
