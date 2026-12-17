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

if (process.argv.includes('--prototype')) {
  // 生成自包含单文件交互原型 docs/prototype/Orca-Tasks.html，复用真实最新 UI 与样式
  const js = await build({
    entryPoints: [at('src/editor/demo.tsx')], write: false, bundle: true, format: 'iife', target: 'chrome120', minify: true, charset: 'utf8',
    jsx: 'automatic', jsxImportSource: 'preact', plugins: [icons], define: { APP_VERSION: JSON.stringify(version) }, legalComments: 'none', logLevel: 'warning'
  })
  const dataJs = await readFile(path.join(assets, 'data.js'), 'utf8')
  const [geist, geistMono] = await Promise.all([
    readFile(path.join(assets, 'fonts/geist.woff2')),
    readFile(path.join(assets, 'fonts/geist-mono.woff2'))
  ])
  const tasksCss = (await readFile(path.join(assets, 'tasks.css'), 'utf8'))
    .replaceAll('url("fonts/geist.woff2")', `url("data:font/woff2;base64,${geist.toString('base64')}")`)
    .replaceAll('url("fonts/geist-mono.woff2")', `url("data:font/woff2;base64,${geistMono.toString('base64')}")`)
  const [helpCss, promptCss, chromeCss] = await Promise.all([
    readFile(at('src/editor/help.css'), 'utf8'),
    readFile(at('src/editor/prompt.css'), 'utf8'),
    readFile(path.join(assets, 'chrome.css'), 'utf8')
  ])
  const barCss = `
    html, body, #app { height: 100%; margin: 0; overflow: hidden; }
    .pt { height: 100%; display: grid; grid-template-rows: 42px minmax(0, 1fr); background: #f2f2f0; }
    .dark .pt { background: #121212; }
    .pt-bar { display: flex; align-items: center; gap: 8px; padding: 0 14px; border-bottom: 1px solid #e2e2df; background: #fafaf8; color: #1f1f1f; font: 12.5px/1 "Geist Tasks", "PingFang SC", "Microsoft YaHei UI", sans-serif; }
    .dark .pt-bar { background: #1a1a1a; border-color: #2b2b2b; color: #e8e8e6; }
    .pt-bar b { font-weight: 600; }
    .pt-bar span { color: #70706c; }
    .dark .pt-bar span { color: #9a9a95; }
    .pt-bar i { flex: 1; }
    .pt-bar button, .pt-bar select { height: 28px; border: 1px solid #d9d9d5; background: #fff; color: inherit; border-radius: 7px; padding: 0 9px; font: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
    .dark .pt-bar button, .dark .pt-bar select { background: #232323; border-color: #363636; }
    .pt-bar button svg { width: 14px; height: 14px; }
    .pt-win { min-height: 0; overflow: hidden; }
    .orca-app { min-height: 0; height: 100%; overflow: hidden; }
  `
  const minCss = await build({
    stdin: { contents: [tasksCss, helpCss, promptCss, chromeCss, barCss].join('\n'), loader: 'css' },
    write: false, minify: true, charset: 'utf8', target: 'chrome120', logLevel: 'warning'
  })
  const safeData = dataJs.replace(/<\/script/gi, '<\\/script')
  const safeJs = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orca Tasks 交互原型</title>
<style>${minCss.outputFiles[0].text}</style>
</head>
<body>
<div id="app"></div>
<script>${safeData}</script>
<script>${safeJs}</script>
</body>
</html>
`
  await writeFile(at('docs/prototype/Orca-Tasks.html'), html, 'utf8')
} else if (process.argv.includes('--demo')) {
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
