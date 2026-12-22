import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import CollectionProvider from './collection/Collection'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: '#3e735e',
          colorBgContainer: '#fffefa',
          colorLink: '#34674e',
          colorText: '#343b36',
          colorBorder: '#dad7ca',
          borderRadius: 10,
          fontFamily: 'inherit',
          controlHeight: 36,
        },
        components: {
          Button: { primaryShadow: 'none', defaultShadow: '0 1px 2px #493e290a' },
          Slider: { trackBg: '#3e735e', handleColor: '#3e735e', handleSize: 12 },
          Segmented: { trackBg: '#eeebe2', itemSelectedColor: '#305f4b', itemColor: '#5f6259' },
        },
      }}
    >
      <CollectionProvider>
        <App />
      </CollectionProvider>
    </ConfigProvider>
  </StrictMode>,
)
