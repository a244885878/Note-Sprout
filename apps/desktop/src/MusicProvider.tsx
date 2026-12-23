import { useEffect, useState, type ReactNode } from 'react'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'

export default function MusicProvider({ children }: { children: ReactNode }) {
  const [touch, setTouch] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia?.('(pointer: coarse)').matches,
  )
  useEffect(() => {
    // 触屏会在点击后补发鼠标移出事件。触摸只用点击控制说明，外接鼠标和键盘仍保留提示。
    const pointer = (event: PointerEvent) => setTouch(event.pointerType === 'touch')
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab') setTouch(false)
    }
    document.addEventListener('pointerover', pointer, true)
    document.addEventListener('keydown', keyboard, true)
    return () => {
      document.removeEventListener('pointerover', pointer, true)
      document.removeEventListener('keydown', keyboard, true)
    }
  }, [])
  return (
    <ConfigProvider
      locale={zhCN}
      getPopupContainer={(trigger) => trigger?.closest<HTMLElement>('#root') ?? document.body}
      button={{ autoInsertSpace: false }}
      popover={{ trigger: touch ? 'click' : ['hover', 'click'] }}
      tooltip={{
        trigger: ['hover', 'focus'],
        mouseEnterDelay: 0.3,
        styles: ({ props }) => ({
          root: touch && !props.trigger?.includes('click') ? { display: 'none' } : {},
          container: { overflowWrap: 'anywhere' },
        }),
      }}
      theme={{
        token: {
          colorPrimary: '#486e56',
          colorPrimaryHover: '#395e47',
          colorPrimaryActive: '#284b37',
          colorBgContainer: '#fffefa',
          colorLink: '#34674e',
          colorLinkHover: '#234e36',
          colorText: '#2d4035',
          colorTextPlaceholder: '#667267',
          colorBorder: '#c9cfc3',
          borderRadius: 10,
          fontFamily: 'inherit',
          controlHeight: 36,
        },
        components: {
          Select: {
            optionSelectedBg: '#e4efdf',
            optionSelectedColor: '#29583e',
            optionActiveBg: '#f5f2e7',
            optionHeight: 38,
            controlItemBgActiveHover: '#dcebdc',
            activeOutlineColor: '#50736222',
          },
          Tooltip: { colorBgSpotlight: '#425c50', maxWidth: 320 },
          Button: {
            primaryShadow: 'none',
            defaultShadow: '0 1px 2px #493e290a',
            textHoverBg: '#31573b10',
          },
          Slider: {
            trackBg: '#507362',
            trackHoverBg: '#325a43',
            handleColor: '#507362',
            handleActiveColor: '#325a43',
            handleSize: 12,
          },
          Segmented: { trackBg: '#edece5', itemSelectedColor: '#305f43', itemColor: '#4e574e' },
        },
      }}
    >
      {children}
    </ConfigProvider>
  )
}
