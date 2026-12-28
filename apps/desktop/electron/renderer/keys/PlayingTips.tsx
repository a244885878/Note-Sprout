import { ArrowRightOutlined, CustomerServiceOutlined } from '@ant-design/icons'
import { useLayout } from './layout'
import { controls } from './mapping'

export { BandHelp, DynamicsTip } from '../../../src/help/PlayingTips'

export function PlayingTip({ pressedKeys }: { pressedKeys: string[] }) {
  const layout = useLayout()
  const easy = layout === 'easy'
  const keys = controls[layout]
  const examples = [
    {
      label: '依次按',
      keys: easy ? ['A', 'S', 'D'] : ['Q', 'W', 'E'],
      result: 'Do Re Mi',
      chord: false,
    },
    {
      label: '同时按',
      keys: easy ? ['A', 'D', 'G'] : ['Q', '3', 'T'],
      result: easy ? 'C 大三和弦' : 'C 小三和弦',
      chord: true,
    },
  ]
  return (
    <div className="playing-help">
      <h2>
        <CustomerServiceOutlined aria-hidden />
        {easy ? '简易指法' : '专业指法'}
      </h2>
      <div className="key-examples">
        {examples.map((row) => (
          <div className="key-example" key={row.label}>
            <span>{row.label}</span>
            <span className="example-keys" dir="ltr">
              {row.keys.map((key, i) => (
                <span key={key}>
                  {i > 0 && (
                    <span className="key-joiner" aria-hidden>
                      {row.chord ? '+' : <ArrowRightOutlined />}
                    </span>
                  )}
                  <kbd data-black={key === '3'} data-held={pressedKeys.includes(key)}>
                    {key}
                  </kbd>
                </span>
              ))}
            </span>
            <span>{row.result}</span>
          </div>
        ))}
      </div>
      <dl>
        <dt>键盘布局</dt>
        <dd>点琴键上方的音域，选择简易或专业指法，试按组合键。</dd>
        <dt>黑键</dt>
        <dd>
          {easy
            ? '按住 Shift（⇧）再按字母或数字。第 3、7 列保留白键。要同时弹黑白键，可换专业指法。'
            : '上下两区分别使用独立的黑键和白键，能同时按下。'}
        </dd>
        <dt>手弹换区</dt>
        <dd>
          {keys.down} 降八度，{keys.reset} 复位，{keys.up} 升八度。演奏时自动换区。
        </dd>
        <dt>全曲移调</dt>
        <dd>在曲名下方调半音，在音色设置里调整全曲八度。</dd>
        <dt>延音</dt>
        <dd>原生演奏时按住空格延音，松开收音。</dd>
        <dt>跟谱练习</dt>
        <dd>按住亮键，进度条满后松手。点谱面上的音符可选起点。</dd>
        <dt>正式演奏</dt>
        <dd>倒数四拍后开始，错音或漏音不会中断演奏。</dd>
      </dl>
      <p className="tip-footnote">上方示例按默认手弹音区标注，实际提示跟随当前曲谱。</p>
    </div>
  )
}
