import { useEffect, useMemo, useState } from 'react'
import { Button, Modal, Segmented, Switch } from 'antd'
import { ControlOutlined, UndoOutlined } from '@ant-design/icons'
import { code, controls, keyRow, resolveKey, type Layout } from './mapping'
import { saveLayout } from './layout'

const rows = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']
type Props = { initial: Layout; reset: () => void; close: () => void }

function Preview({ layout, error }: { layout: Layout; error: boolean }) {
  const [black, setBlack] = useState(false)
  const [held, setHeld] = useState<Record<string, string>>({})
  const [shifts, setShifts] = useState<string[]>([])
  const notes = useMemo(() => new Map(keyRow(layout, 0).map((k) => [k.code, k])), [layout])
  const actions = controls[layout]
  const control: Record<string, string> = {
    [actions.down]: '降八度',
    [actions.reset]: '复位',
    [actions.up]: '升八度',
  }
  const easy = layout === 'easy'
  const shifted = easy && (black || shifts.length > 0)
  useEffect(() => {
    const clear = () => {
      setHeld({})
      setShifts([])
    }
    function down(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey)
        return
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        setShifts((s) => [...s, event.code])
        return
      }
      if (!/^(Key[A-Z]|Digit[0-9])$/.test(event.code)) return
      const key = resolveKey(layout, event.code, black || event.shiftKey)
      setHeld((state) => ({ ...state, [event.code]: key?.source ?? event.code }))
    }
    function up(event: KeyboardEvent) {
      if (event.code.startsWith('Shift')) setShifts((s) => s.filter((id) => id !== event.code))
      setHeld((state) => {
        if (!(event.code in state)) return state
        const next = { ...state }
        delete next[event.code]
        return next
      })
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [black, layout])
  const pressed = Object.keys(held)
  return (
    <>
      <div className="desk-keys-heading">
        <strong>
          {easy ? '四排白键' : '黑白键独立'} <span>{easy ? 'C3 – B6' : 'C3 – E5'}</span>
        </strong>
        {easy && (
          <label>
            预览 Shift 黑键{' '}
            <Switch
              size="small"
              aria-label="预览 Shift 黑键"
              checked={shifted}
              onChange={setBlack}
            />
          </label>
        )}
      </div>
      <div className="desk-keys-board" aria-label="默认音区指法预览">
        {rows.map((row) => (
          <div key={row}>
            {Array.from(row).map((label) => {
              const id = code(label)
              const source = held[id] ?? resolveKey(layout, id, shifted)?.source
              const key = source && notes.get(source)
              return (
                <kbd
                  key={label}
                  data-code={id}
                  data-kind={
                    control[label] ? 'control' : !key ? 'unused' : key.black ? 'black' : 'white'
                  }
                  data-held={!!held[id]}
                >
                  <b>{key ? key.label : label}</b>
                  <span>{key ? key.note : (control[label] ?? '—')}</span>
                </kbd>
              )
            })}
          </div>
        ))}
      </div>
      <div className="desk-key-readout" role="status">
        {pressed.length ? (
          <>
            <strong>收到 {pressed.length} 键</strong>
            <span>{pressed.map((p) => notes.get(held[p]!)?.label ?? p.at(-1)).join(' + ')}</span>
          </>
        ) : (
          <span>按下电脑键盘试试，已收到的键会亮起。测试时不发声。</span>
        )}
      </div>
      {error ? (
        <div role="alert" className="desk-key-advice desk-key-error">
          无法保存到本机，当前布局保持不变。请检查可用空间后重试。
        </div>
      ) : (
        <div className="desk-key-advice">
          {easy
            ? '按住 Shift（⇧）弹黑键。每排第 3、7 列仍弹白键。黑白键需要同时按下时，建议使用专业指法。'
            : '用 Q + 3 + T 或 5 + 7 + 9 测试三键和弦。若少亮一键，试试另一组组合键。'}
        </div>
      )}
    </>
  )
}

export default function Settings({ initial, reset, close }: Props) {
  const [open, setOpen] = useState(true)
  const [layout, setLayout] = useState<Layout>(initial)
  const [error, setError] = useState(false)
  const cancel = () => setOpen(false)
  function save() {
    if (!saveLayout(layout)) return setError(true)
    if (layout !== initial) reset()
    cancel()
  }
  return (
    <Modal
      open={open}
      centered
      className="desk-key-modal"
      width={706}
      title={
        <span className="desk-key-title">
          <ControlOutlined aria-hidden />
          键盘映射
        </span>
      }
      onCancel={cancel}
      afterClose={close}
      footer={
        <div className="desk-key-footer">
          <Button
            icon={<UndoOutlined aria-hidden />}
            type="text"
            onClick={() => {
              reset()
              cancel()
            }}
          >
            恢复默认音区
          </Button>
          <Button onClick={cancel}>取消</Button>
          <Button type="primary" onClick={save}>
            保存布局
          </Button>
        </div>
      }
    >
      <Segmented<Layout>
        block
        aria-label="选择键盘布局"
        value={layout}
        onChange={(next) => {
          setLayout(next)
          setError(false)
        }}
        options={[
          { label: '专业 · 29 键', value: 'pro' },
          { label: '简易 · 4 排', value: 'easy' },
        ]}
      />
      <Preview key={layout} layout={layout} error={error} />
    </Modal>
  )
}
