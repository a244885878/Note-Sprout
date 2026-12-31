import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { compile } from 'sass'
import { build, type Plugin } from 'vite'

const filename = 'downloads/NoteSprout-Converter.html'
const tool = fileURLToPath(new URL('../../tools/converter/', import.meta.url))
const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = join(root, 'local-resources/scores')
const read = (name: string) => readFileSync(join(tool, name), 'utf8')

const src = join(root, 'apps/desktop/src')
// 单文件工具按演奏室的顺序嵌入字体、共享组件和工具专用样式。
const style = (path: string) => compile(join(src, path), { charset: false }).css

function embeddedFonts() {
  const css = style('theme/typography.scss')
  const license = [
    'font-licenses.txt',
    'FluidR3-LICENSE.txt',
    'Folk-LICENSE.txt',
    'Grand-LICENSE.txt',
  ]
    .map((name) => readFileSync(join(root, 'apps/desktop/public', name), 'utf8'))
    .join('\n')
  return (
    `/* ${license} */\n` +
    css.replace(
      /url\(['"]?\.\.\/assets\/fonts\/([\w-]+\.woff2)['"]?\)/g,
      (_, name: string) =>
        `url(data:font/woff2;base64,${readFileSync(join(src, 'assets/fonts', name)).toString('base64')})`,
    )
  )
}

// 在线入口和下载文件共用一个产物，脚本、样式、音高分析线程均内联，支持 file://。
async function standalone(local: boolean) {
  const result = await build({
    configFile: false,
    // 开发服务器内也打包生产版 React，保持 JSX 调用与运行时一致。
    oxc: { jsx: { development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2022',
      lib: {
        entry: join(root, 'apps/desktop/src/converter/main.tsx'),
        name: 'NoteSproutConverter',
        formats: ['iife'],
      },
    },
  })
  const bundle = Array.isArray(result) ? result[0] : result
  if (!bundle || !('output' in bundle)) throw new Error('转谱工具需要打包为单文件')
  const [script, ...assets] = bundle.output
  if (!script || script.type !== 'chunk') throw new Error('转谱工具缺少脚本')
  // 与演奏室共用的音色菜单等组件会带入 CSS。样式与脚本都必须内嵌。
  const styles = assets.map((asset) => {
    if (asset.type !== 'asset' || !asset.fileName.endsWith('.css'))
      throw new Error('转谱工具不能依赖额外文件')
    return Buffer.from(asset.source).toString('utf8')
  })
  const code = script.code
  return (
    read('index.html')
      // 工具链许可中含有以 */ 结尾的路径模式，不能放进 CSS 注释。
      .replace('</head>', () => {
        const notice = readFileSync(join(root, 'apps/desktop/public/Enhance-LICENSE.txt'), 'utf8')
        return `<script type="text/plain" id="enhance-license">${notice.replace(/<\/script/gi, '<\\/script')}</script>\n</head>`
      })
      .replace('data-local="false"', 'data-local="' + local + '"')
      .replace(
        '/* css */',
        () =>
          embeddedFonts() +
          styles.join('\n') +
          style('converter/Converter.scss').replace('WINDOWSILL', () =>
            readFileSync(join(root, 'apps/desktop/src/assets/windowsill.jpg')).toString('base64'),
          ),
      )
      .replace('/* js */', () => code.replace(/<\/script/gi, '<\\/script'))
  )
}

export function converter(readScores: () => unknown[], local: boolean): Plugin {
  return {
    name: 'notesprout-converter',
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: filename, source: await standalone(false) })
    },
    transformIndexHtml() {
      if (local)
        return [
          {
            tag: 'script',
            attrs: { id: 'personal-scores', type: 'application/json' },
            children: JSON.stringify(readScores()).replaceAll('<', '\\u003c'),
            injectTo: 'head',
          },
        ]
    },
    configureServer(server) {
      if (!local) return
      server.middlewares.use(async (req, res, next) => {
        if (req.url === '/' + filename && req.method === 'GET') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          try {
            res.end(await standalone(true))
          } catch (error) {
            next(error)
          }
          return
        }
        if (req.url !== '/downloads/import-score' || req.method !== 'POST') return next()
        // 仅本机开发服务器接受同源写入。文件名和目标目录始终由本机生成。
        const host = req.headers.host
        const peer = req.socket.remoteAddress
        function reply(status: number, message: string) {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ message }))
        }
        if (
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer ?? '') ||
          !/^(127\.0\.0\.1|localhost):\d+$/.test(host ?? '') ||
          req.headers.origin !== 'http://' + host ||
          req.headers['content-type'] !== 'application/json' ||
          req.headers['x-notesprout'] !== 'converter'
        )
          return reply(403, '请从本机音芽页面打开工具。')
        try {
          const chunks: Buffer[] = []
          let bytes = 0
          for await (const chunk of req) {
            bytes += chunk.length
            if (bytes > 262144) return reply(413, '曲谱超过 256 KB，请分段保存。')
            chunks.push(chunk)
          }
          const score = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          const { arrange } = await server.ssrLoadModule('/src/library/score/arrangement.ts')
          arrange(score)
          const encoded = JSON.stringify(score)
          if (Buffer.byteLength(encoded) > 262144)
            return reply(413, '曲谱超过 256 KB，请分段保存。')
          const key = createHash('sha256').update(encoded).digest('hex')
          if (
            readScores().some(
              (row) => row && typeof row === 'object' && 'fileKey' in row && row.fileKey === key,
            )
          )
            return reply(409, '项目里已有这份曲谱。')
          const localDir = join(root, 'local-resources')
          mkdirSync(localDir, { recursive: true })
          if (realpathSync(localDir) !== localDir) throw new Error()
          mkdirSync(directory, { recursive: true })
          if (realpathSync(directory) !== directory) throw new Error()
          writeFileSync(join(directory, randomUUID() + '.notes.json'), encoded, {
            flag: 'wx',
            mode: 0o600,
          })
          reply(201, '已保存到项目 local-resources/scores/。请刷新音芽页面，在曲库中选曲。')
        } catch {
          reply(400, '未能保存到项目，请检查曲谱、目录和写入权限。')
        }
      })
    },
  }
}
