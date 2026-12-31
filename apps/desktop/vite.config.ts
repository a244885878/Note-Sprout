import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { converter } from './converter.ts'
import { readScores } from './personalScores.ts'
import { voiceModel } from './voiceModel.ts'

export default defineConfig(({ command, mode }) => ({
  define: {
    'import.meta.env.NS_PERSONAL_SCORES': JSON.stringify(mode === 'personal' ? readScores() : []),
  },
  plugins: [
    react(),
    voiceModel(),
    converter(readScores, command === 'serve' && mode === 'development'),
  ],
  // 保留相对资源路径，桌面壳可以直接复用 dist。
  base: './',
  resolve: {
    alias: {
      // 桌面键位与引导共用网页乐理和原谱，仅覆盖桌面入口。
      ...(mode === 'desktop'
        ? {
            './useInstrument': fileURLToPath(
              new URL('./electron/renderer/keys/layout.ts', import.meta.url),
            ),
            '@/piano/keyboard/Octaves': fileURLToPath(
              new URL('./electron/renderer/keys/Octaves.tsx', import.meta.url),
            ),
            '../help/PlayingTips': fileURLToPath(
              new URL('./electron/renderer/keys/PlayingTips.tsx', import.meta.url),
            ),
          }
        : {}),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // 只在桌面构建接入本机人声复核。网页和单文件工具沿用原来的 Worker。
      ...(mode === 'desktop'
        ? {
            './vocalScore': fileURLToPath(
              new URL('./electron/renderer/singing/analysis/ensemble.ts', import.meta.url),
            ),
            './runEnhancement': fileURLToPath(
              new URL('./electron/renderer/import/review.ts', import.meta.url),
            ),
            './native': fileURLToPath(
              new URL('./electron/renderer/transcription/review.ts', import.meta.url),
            ),
            '../../importer/enhance/native': fileURLToPath(
              new URL('./electron/renderer/transcription/review.ts', import.meta.url),
            ),
          }
        : {}),
    },
  },
  build: {
    // 个人包在应用目录之外，不清空用户资源目录。
    emptyOutDir: mode === 'personal' ? false : undefined,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // 基础音色仍随页面加载。单独按内容缓存，界面更新时可复用原采样。
            {
              name: 'fluid-pcm',
              test: /[\\/]assets[\\/]FluidR3\.bin(?:\?|$)/,
              priority: 6,
            },
            {
              name: 'folk-pcm',
              test: /[\\/]assets[\\/]Folk\.bin(?:\?|$)/,
              priority: 6,
            },
            {
              name: 'react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 5,
            },
            {
              name: 'antd',
              test: /[\\/]node_modules[\\/]antd[\\/]/,
              priority: 2,
            },
            {
              name: 'rc',
              test: /[\\/]node_modules[\\/](@rc-component|@ant-design)[\\/]/,
              priority: 4,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 3001,
    host: '127.0.0.1',
    // 演奏室与转谱工具同源。避免 Vary: Origin 使 WebKit 无法复用预载字体。
    cors: false,
    fs: {
      allow: ['.', '../../packages', '../../node_modules'],
    },
  },
  preview: { host: '127.0.0.1' },
}))
