#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { launch } from './browser.mjs'

const USAGE = `usage: demo.mjs <info|sheet|render|preview> <dir> [options]
  info      print the timeline as JSON: size, duration, each cut's start and end
  sheet     write one PNG, three frames per cut (0.3 s in, middle, last)
  render    write the mp4
  preview   serve the page with a scrubber and a rate slider until interrupted

  --page FILE     page inside <dir> (default page.html)
  --cuts A-B      sheet and render only these cuts, e.g. 4 or 2-5
  --fps N         render frame rate (default 30)
  --scale N       output pixels per stage pixel (default 1; 0.5 drafts, 2 turns 1920x1080 into 4K)
  --thumb PX      sheet frame width (default 640)
  --out FILE      default <dir>/out/demo.mp4 or <dir>/out/sheet.png
  --port N        preview port (default 4400)`

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    page: { type: 'string', default: 'page.html' },
    cuts: { type: 'string' },
    fps: { type: 'string', default: '30' },
    scale: { type: 'string', default: '1' },
    thumb: { type: 'string', default: '640' },
    out: { type: 'string' },
    port: { type: 'string', default: '4400' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

const [command, dirArg] = positionals
const COMMANDS = { info, sheet, render, preview }
if (opts.help || !COMMANDS[command] || !dirArg) {
  console.error(USAGE)
  process.exit(opts.help ? 0 : 2)
}

const dir = resolve(dirArg)
if (!existsSync(join(dir, opts.page))) fail(`no ${opts.page} in ${dir}`)
const PLAYER = join(dirname(fileURLToPath(import.meta.url)), 'player.js')
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

function fail(message) {
  console.error(message)
  process.exit(2)
}

async function serve(port) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = path === '/_player.js' ? PLAYER : resolve(dir, `.${path}`)
    const inside = file === PLAYER || file.startsWith(dir + sep)
    if (path === '/favicon.ico') {
      res.writeHead(204).end()
      return
    }
    if (!inside || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('not found')
      return
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    res.end(readFileSync(file))
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { server, url: `http://127.0.0.1:${server.address().port}/${opts.page}` }
}

async function open() {
  const { server, url } = await serve(0)
  const browser = await launch()
  const close = async () => {
    await browser.close()
    server.close()
  }
  const stage = async (viewport, deviceScaleFactor) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor })
    const page = await context.newPage()
    const problems = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
    })
    await page.goto(`${url}?render`)
    let timeline
    try {
      timeline = await page.evaluate(() => window.demo.ready)
    } catch (error) {
      problems.push(error.message)
    }
    problems.push(...(timeline?.errors ?? []))
    if (problems.length) {
      await close()
      console.error(problems.join('\n'))
      process.exit(1)
    }
    return { page, timeline }
  }
  const { timeline } = await stage({ width: 1280, height: 720 }, 1)
  return { browser, timeline, stage, close }
}

function selected(timeline) {
  if (!opts.cuts) return timeline.cuts
  const [from, to = from] = opts.cuts.split('-').map(Number)
  const cuts = timeline.cuts.filter((cut) => cut.n >= from && cut.n <= to)
  if (!cuts.length) fail(`--cuts ${opts.cuts}: the page has cuts 1-${timeline.cuts.length}`)
  return cuts
}

function outFile(name) {
  const file = resolve(opts.out ?? join(dir, 'out', name))
  mkdirSync(dirname(file), { recursive: true })
  return file
}

async function info() {
  const { timeline, close } = await open()
  await close()
  console.log(JSON.stringify({ size: timeline.size, duration: timeline.duration, cuts: timeline.cuts }, null, 2))
}

async function sheet() {
  const { browser, timeline, stage, close } = await open()
  const thumb = Number(opts.thumb)
  const { page } = await stage(timeline.size, thumb / timeline.size.width)
  const rows = []
  for (const cut of selected(timeline)) {
    const wall = cut.end - cut.start
    const times = [cut.start + Math.min(0.3, wall / 4), cut.start + wall / 2, cut.end - 1 / Number(opts.fps)]
    const frames = []
    for (const t of times) {
      await page.evaluate((at) => window.demo.seek(at), t)
      frames.push({ t, png: (await page.screenshot({ type: 'png' })).toString('base64') })
    }
    rows.push({ cut, frames })
  }
  const board = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage()
  await board.setContent(`<body style="margin:0;padding:12px;background:#111;color:#eee;font:14px ui-monospace,Menlo,monospace;width:max-content">
    ${rows
      .map(
        ({ cut, frames }) => `<div style="margin-bottom:12px">
          <div style="padding:4px 0">cut ${cut.n} &middot; ${cut.start.toFixed(2)}-${cut.end.toFixed(2)} s</div>
          <div style="display:flex;gap:8px">${frames
            .map(
              ({ t, png }) => `<figure style="margin:0">
                <img width="${thumb}" src="data:image/png;base64,${png}" style="display:block">
                <figcaption style="padding-top:2px;color:#999">${t.toFixed(2)} s</figcaption></figure>`,
            )
            .join('')}</div></div>`,
      )
      .join('')}</body>`)
  const file = outFile('sheet.png')
  await board.locator('body').screenshot({ path: file })
  await close()
  console.log(file)
}

async function render() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
  } catch {
    fail('ffmpeg not found: brew install ffmpeg')
  }
  const { timeline, stage, close } = await open()
  const fps = Number(opts.fps)
  const { page } = await stage(timeline.size, Number(opts.scale))
  const cuts = selected(timeline)
  const first = Math.round(cuts[0].start * fps)
  const last = Math.round(cuts.at(-1).end * fps)
  const file = outFile('demo.mp4')
  const part = `${file}.${process.pid}.part.mp4`
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
      '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-bitexact',
      part,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
  const encoded = once(ffmpeg, 'exit')
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      ffmpeg.kill('SIGKILL')
      rmSync(part, { force: true })
      process.exit(130)
    })
  for (let frame = first; frame < last; frame++) {
    await page.evaluate((at) => window.demo.seek(at), frame / fps)
    const png = await page.screenshot({ type: 'png' })
    if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, 'drain')
    if ((frame - first) % fps === 0) process.stderr.write(`\r${frame - first}/${last - first} frames`)
  }
  ffmpeg.stdin.end()
  const [code] = await encoded
  process.stderr.write(`\r${last - first}/${last - first} frames\n`)
  await close()
  if (code !== 0) {
    rmSync(part, { force: true })
    process.exit(1)
  }
  renameSync(part, file)
  console.log(file)
}

async function preview() {
  const { url } = await serve(Number(opts.port))
  console.log(url)
}

await COMMANDS[command]()
