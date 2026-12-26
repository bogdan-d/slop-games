// Bundles src/ into one self-contained dist/index.html. `--serve` also rebuilds and reloads on change.
import { context } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'

const serve = process.argv.includes('--serve')
const clients = new Set()

const inlineHtml = {
  name: 'inline-html',
  setup: build => build.onEnd(async result => {
    if (result.errors.length) return
    const text = ext => result.outputFiles.find(f => f.path.endsWith(ext)).text
    const reload = serve ? '<script>new EventSource("/reload").onmessage = () => location.reload()</script>' : ''
    const html = (await readFile('index.html', 'utf8'))
      .replace('<!-- style -->', () => `<style>${text('.css')}</style>`)
      .replace('<!-- script -->', () => `<script>${text('.js').replaceAll('</script', '<\\/script')}</script>${reload}`)
    await mkdir('dist', { recursive: true })
    await writeFile('dist/index.html', html)
    console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB`)
    for (const c of clients) c.write('data: reload\n\n')
  }),
}

const ctx = await context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  write: false,
  outdir: 'dist',
  format: 'iife',
  target: 'es2022',
  minify: !serve,
  loader: { '.woff2': 'dataurl' },
  plugins: [inlineHtml],
  logLevel: 'info',
})

if (serve) {
  await ctx.watch()
  createServer(async (req, res) => {
    if (req.url === '/reload') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      clients.add(res)
      req.on('close', () => clients.delete(res))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(await readFile('dist/index.html'))
  }).listen(5173, '127.0.0.1', () => console.log('http://localhost:5173'))
} else {
  await ctx.rebuild()
  await ctx.dispose()
}
