import { useLayoutEffect, useRef, useState } from 'react'
import type { Mode, Session } from '../../piano/session/session'

const preference = 'notesprout.immersive'

function savedChoice() {
  try {
    return localStorage.getItem(preference) === 'on'
  } catch {
    return false
  }
}

export function useImmersion(mode: Session['mode']) {
  const [enabled, setEnabled] = useState(savedChoice)
  const [requested, setRequested] = useState<Mode>()
  const active = requested !== undefined && requested === mode
  const stand = useRef<HTMLElement>(null)
  const lastMode = useRef<Mode | undefined>(undefined)
  function change(value: boolean) {
    setEnabled(value)
    try {
      localStorage.setItem(preference, value ? 'on' : 'off')
    } catch {
      // 拒绝本地存储时仍能在这次打开的页面使用。
    }
  }

  // 只在点击入口且演奏实际开始后收起界面。退出不暂停，也不因翻页、暂停或
  // 换音色而重新进入。停止、失焦中断与自然结束都由现有演奏状态驱动。
  useLayoutEffect(() => {
    if (!active) {
      const last = lastMode.current
      if (last) {
        lastMode.current = undefined
        const trigger = stand.current?.querySelector<HTMLElement>(`.actions [data-mode="${last}"]`)
        // 等隐藏区恢复可交互后再交还焦点，不能抢走歌词编辑器的输入焦点。
        const frame = requestAnimationFrame(() => {
          if (document.activeElement === document.body) trigger?.focus({ preventScroll: true })
        })
        return () => cancelAnimationFrame(frame)
      }
      return
    }
    lastMode.current = requested
    stand.current?.querySelector<HTMLElement>('.immersive-actions')?.focus({ preventScroll: true })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' })
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing)
        return
      // 先让当前浮层处理自己的 Esc。
      if (
        document.querySelector(
          '.ant-modal-wrap:not([style*="display: none"]), .ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden)',
        )
      )
        return
      event.preventDefault()
      setRequested(undefined)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, requested])
  return {
    stand,
    enabled,
    change,
    active,
    enter: (target: Mode) => setRequested(enabled ? target : undefined),
    exit: () => setRequested(undefined),
  }
}
