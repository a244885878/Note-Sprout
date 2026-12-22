import type { ReactNode } from 'react'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'

export default function MusicProvider({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      tooltip={{
        trigger: ['hover', 'focus'],
        mouseEnterDelay: 0.3,
        styles: { container: { overflowWrap: 'anywhere' } },
      }}
      theme={{
        token: {
          colorPrimary: '#507362',
          colorBgContainer: '#fffefa',
          colorLink: '#34674e',
          colorText: '#343b36',
          colorBorder: '#dad7ca',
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
          Button: { primaryShadow: 'none', defaultShadow: '0 1px 2px #493e290a' },
          Slider: { trackBg: '#507362', handleColor: '#507362', handleSize: 12 },
          Segmented: { trackBg: '#eeebe2', itemSelectedColor: '#305f4b', itemColor: '#5f6259' },
        },
      }}
    >
      {children}
    </ConfigProvider>
  )
}
