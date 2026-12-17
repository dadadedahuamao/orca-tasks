// 构建插件产物。--demo 额外生成演示页面到 .demo
import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const assets = at('docs/prototype/assets')

// 图标、样式和字体只在原型目录维护一份
const icons = {
  name: 'icons',
  setup(b) {
    b.onResolve({ filter: /^virtual:icons$/ }, (a) => ({ path: a.path, namespace: 'icons' }))
    b.onLoad({ filter: /.*/, namespace: 'icons' }, async () => {
      const text = await readFile(path.join(assets, 'icons.js'), 'utf8')
      const used = new Function('window', text + '\nreturn window.ICONS')({})
      return { contents: JSON.stringify(used), loader: 'json' }
    })
  }
}
const { version } = JSON.parse(await readFile(at('package.json'), 'utf8'))
const editor = (entry, out) =>
  build({
    entryPoints: [at('src/editor', entry)], outfile: out, bundle: true, format: 'iife', target: 'chrome120', minify: true, charset: 'utf8',
    jsx: 'automatic', jsxImportSource: 'preact', plugins: [icons], define: { APP_VERSION: JSON.stringify(version) }, legalComments: 'none', logLevel: 'warning'
  })
const copyAssets = async (dir) => {
  await mkdir(dir, { recursive: true })
  await cp(at('assets/icon.png'), path.join(dir, 'icon.png'))
  await cp(at('src/editor/help.css'), path.join(dir, 'help.css'))
  await cp(at('src/editor/prompt.css'), path.join(dir, 'prompt.css'))
  await cp(path.join(assets, 'tasks.css'), path.join(dir, 'tasks.css'))
  await cp(path.join(assets, 'fonts'), path.join(dir, 'fonts'), { recursive: true })
}

if (process.argv.includes('--demo')) {
  const dir = at('.demo')
  await rm(dir, { recursive: true, force: true })
  await copyAssets(dir)
  await cp(path.join(assets, 'data.js'), path.join(dir, 'data.js'))
  await editor('demo.tsx', path.join(dir, 'main.js'))
  const html = await readFile(at('src/editor/index.html'), 'utf8')
  await writeFile(path.join(dir, 'index.html'), html.replace('<script src="main.js">', '<script src="data.js"></script>\n    <script src="main.js">'))
} else {
  await rm(at('dist'), { recursive: true, force: true })
  await copyAssets(at('dist/editor'))
  await cp(at('src/editor/index.html'), at('dist/editor/index.html'))
  await editor('main.tsx', at('dist/editor/main.js'))
  const licenses = [['Preact (MIT)', at('node_modules/preact/LICENSE')], ['Lucide (ISC)', at('docs/prototype/LICENSE-lucide.txt')], ['Geist (OFL)', at('docs/prototype/assets/fonts/LICENSE-geist.txt')]]
  const texts = await Promise.all(licenses.map(async ([name, file]) => `${name}\n\n${(await readFile(file, 'utf8')).trim()}\n`))
  await writeFile(at('dist/editor/LICENSES.txt'), texts.join('\n---\n\n'))
  await build({
    entryPoints: [at('src/worker/index.ts')], outfile: at('dist/worker.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20', charset: 'utf8',
    define: { APP_VERSION: JSON.stringify(version) }, legalComments: 'none', logLevel: 'warning'
  })
  await build({
    entryPoints: [at('src/mcp/server.ts')], outfile: at('dist/mcp.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20', charset: 'utf8',
    define: { APP_VERSION: JSON.stringify(version) }, legalComments: 'none', logLevel: 'warning'
  })
}

// --pack 生成只含运行文件的安装目录
if (process.argv.includes('--pack')) {
  const dir = at('release/task-center')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  for (const f of ['orca-plugin.json', 'dist', 'assets']) await cp(at(f), path.join(dir, f), { recursive: true })
}
