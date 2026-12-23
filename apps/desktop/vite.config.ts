import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { converter } from './converter.ts'

// 只在本机开发和显式的个人构建中读取指定曲谱。不要向浏览器开放整个私人目录。
function readScores() {
  const directory = new URL('../../local-resources/scores/', import.meta.url)
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[a-zA-Z0-9_-]+\.notes\.json$/.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name }) => {
        try {
          const file = new URL(name, directory)
          if (statSync(file).size > 256 * 1024) return null
          return JSON.parse(readFileSync(file, 'utf8'))
        } catch {
          return null
        }
      })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export default defineConfig(({ command, mode }) => ({
  define: {
    'import.meta.env.NS_PERSONAL_SCORES': JSON.stringify(mode === 'personal' ? readScores() : []),
  },
  plugins: [react(), converter(readScores, command === 'serve' && mode === 'development')],
  // 保留相对资源路径，桌面壳可以直接复用 dist。
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    // 个人包在应用目录之外，不清空用户资源目录。
    emptyOutDir: mode === 'personal' ? false : undefined,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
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
