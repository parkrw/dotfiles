#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { launch } from './browser.mjs'

const USAGE = `usage: demo.mjs <command> <dir|video> [options]
       demo.mjs help [command]

  info      print the timeline as JSON: size, duration, each cut's start and end
  sheet     write one PNG, three frames per cut (0.3 s in, middle, last)
  strip     write a PNG of closely spaced frames for each cut's entrance, or around --at
  motion    measure the change from frame to frame and list dead holds, stalls and jumps
  render    write the mp4
  preview   serve the page with a scrubber and a rate slider until interrupted

<dir> holds the page. strip and motion also take a video file, such as a reference clip.
"demo.mjs help <command>" and "demo.mjs <command> --help" list that command's options.`

const OPTION = {
  page: '--page FILE     page inside <dir> (default page.html)',
  cuts: '--cuts A-B      only these cuts, e.g. 4 or 2-5',
  fps: '--fps N         frame rate (default 30)',
  out: '--out FILE      output file',
}

const HELP = {
  info: `usage: demo.mjs info <dir> [options]
  Prints the timeline as JSON: stage size, duration, and each cut's start, end, hold and rate.

  ${OPTION.page}`,
  sheet: `usage: demo.mjs sheet <dir> [options]
  Writes one PNG with a row per cut: 0.3 s in, the middle, and the last frame.

  ${OPTION.page}
  ${OPTION.cuts}
  ${OPTION.fps}
  --thumb PX      frame width (default 640)
  ${OPTION.out} (default <dir>/out/sheet.png)`,
  strip: `usage: demo.mjs strip <dir|video> [options]
  Writes one PNG of closely spaced frames for each cut's entrance: the window starts a third
  of the way before the cut begins. A video file has no cuts of its own, so its hard cuts
  are detected and numbered. Prints each PNG's path.

  --at T[,T...]   one PNG centred on each of these times in seconds, in place of the entrances
  --window S      seconds each PNG covers (default 1)
  --frames N      frames in each PNG, five to a row (default 10)
  --thumb PX      frame width (default 320)
  ${OPTION.page}
  ${OPTION.cuts}
  --out DIR       output directory (default <dir>/out/strips, or <video>-strips beside a video)`,
  motion: `usage: demo.mjs motion <dir|video> [options]
  Steps the page, or reads the video, frame by frame at 320 px wide and measures how much of
  the picture changes from each frame to the next. Prints a row per cut (per detected hard cut
  for a video) and three lists, each entry with its time:

    dead hold   nothing on screen changes for --dead seconds or more
    stall       motion stops for a quarter second or less, then carries on
    jump        one frame changes at least three times as much as the frames either side of it,
                away from the start of a cut

  Look at an entry with: demo.mjs strip <dir|video> --at <time>

  --dead S        seconds without change that make a hold dead (default 2)
  --json          print every hold, stall, jump and cut as JSON
  ${OPTION.page}
  ${OPTION.cuts}
  --fps N         frame rate (default 30; a video file's own rate)`,
  render: `usage: demo.mjs render <dir> [options]
  Writes the mp4. An interrupted render leaves the previous file whole.

  ${OPTION.page}
  ${OPTION.cuts}
  ${OPTION.fps}
  --scale N       output pixels per stage pixel (default 1; 0.5 drafts, 2 turns 1920x1080 into 4K)
  ${OPTION.out} (default <dir>/out/demo.mp4)`,
  preview: `usage: demo.mjs preview <dir> [options]
  Serves the page with a scrubber and a rate slider until interrupted, and prints its URL.

  ${OPTION.page}
  --port N        port (default 4400)`,
}

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    page: { type: 'string', default: 'page.html' },
    cuts: { type: 'string' },
    fps: { type: 'string' },
    scale: { type: 'string', default: '1' },
    thumb: { type: 'string' },
    out: { type: 'string' },
    port: { type: 'string', default: '4400' },
    at: { type: 'string' },
    window: { type: 'string', default: '1' },
    frames: { type: 'string', default: '10' },
    dead: { type: 'string', default: '2' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

const COMMANDS = { info, sheet, strip, motion, render, preview }
const [command, targetArg] = positionals[0] === 'help' ? positionals.slice(1) : positionals
if (opts.help || positionals[0] === 'help') {
  if (command && !HELP[command]) usage()
  console.log(HELP[command] ?? USAGE)
  process.exit(0)
}
if (!COMMANDS[command] || !targetArg) usage()

const target = resolve(targetArg)
const video = existsSync(target) && statSync(target).isFile()
if (video && command !== 'strip' && command !== 'motion')
  fail(`${command} takes a directory holding ${opts.page}; only strip and motion read a video file`)
const dir = video ? dirname(target) : target
if (!video && !existsSync(join(dir, opts.page))) fail(`no ${opts.page} in ${dir}`)
const FPS = Number(opts.fps ?? 30)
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

function usage() {
  console.error(USAGE)
  process.exit(2)
}

function fail(message) {
  console.error(message)
  process.exit(2)
}

function needFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
  } catch {
    fail('ffmpeg not found: brew install ffmpeg')
  }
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
  if (!cuts.length) fail(`--cuts ${opts.cuts}: there are cuts 1-${timeline.cuts.length}`)
  return cuts
}

function outFile(name) {
  const file = resolve(opts.out ?? join(dir, 'out', name))
  mkdirSync(dirname(file), { recursive: true })
  return file
}

async function board(browser, groups, thumb, columns, file) {
  const context = await browser.newContext({ deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><body style="margin:0;padding:12px;background:#111;color:#eee;font:14px ui-monospace,Menlo,monospace;width:max-content">
    ${groups
      .map(
        ({ title, frames }) => `<div style="margin-bottom:12px">
          <div style="padding:4px 0">${title}</div>
          <div style="display:grid;grid-template-columns:repeat(${columns},${thumb}px);gap:8px">${frames
            .map(
              ({ t, png }) => `<figure style="margin:0">
                <img width="${thumb}" src="data:image/png;base64,${png.toString('base64')}" style="display:block">
                <figcaption style="padding-top:2px;color:#999">${t.toFixed(2)} s</figcaption></figure>`,
            )
            .join('')}</div></div>`,
      )
      .join('')}</body>`)
  await page.locator('body').screenshot({ path: file })
  await context.close()
}

async function info() {
  const { timeline, close } = await open()
  await close()
  console.log(JSON.stringify({ size: timeline.size, duration: timeline.duration, cuts: timeline.cuts }, null, 2))
}

async function sheet() {
  const { browser, timeline, stage, close } = await open()
  const thumb = Number(opts.thumb ?? 640)
  const { page } = await stage(timeline.size, thumb / timeline.size.width)
  const groups = []
  for (const cut of selected(timeline)) {
    const wall = cut.end - cut.start
    const frames = []
    for (const t of [cut.start + Math.min(0.3, wall / 4), cut.start + wall / 2, cut.end - 1 / FPS]) {
      await page.evaluate((at) => window.demo.seek(at), t)
      frames.push({ t, png: await page.screenshot({ type: 'png' }) })
    }
    groups.push({ title: `cut ${cut.n} &middot; ${cut.start.toFixed(2)}-${cut.end.toFixed(2)} s`, frames })
  }
  const file = outFile('sheet.png')
  await board(browser, groups, thumb, 3, file)
  await close()
  console.log(file)
}

function probe() {
  try {
    const { streams, format } = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate:format=duration', '-of', 'json', target],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    )
    const [frames, seconds] = streams[0].avg_frame_rate.split('/').map(Number)
    return {
      size: { width: streams[0].width, height: streams[0].height },
      fps: frames / seconds,
      duration: Number(format.duration),
    }
  } catch {
    fail(`${target} is not a video ffprobe can read`)
  }
}

const GRAY_WIDTH = 320
// Measured on h264 renders of held frames: keyframe noise moves a few pixels by up to 21 grey levels
// of 255 and the mean by under 0.02%, while one typed character moves five or more by over 100.
const CHANGED = 24
const STILL_PIXELS = 3
const STILL_CHANGE = 0.02
const HOLD_MIN = 0.5
const STALL_MAX = 0.25
const MOVING = 0.3
const JUMP_MIN = 0.8
const JUMP_RATIO = 3
const CUT_AREA = 0.3

function grayFilter(size) {
  const height = Math.round((size.height * GRAY_WIDTH) / size.width / 2) * 2
  return { bytes: GRAY_WIDTH * height, filter: `scale=${GRAY_WIDTH}:${height}:flags=area,format=gray` }
}

// One entry per frame: change is the mean grey difference from the frame before, in percent of
// full range, pixels the count that changed and area their share of the frame.
async function deltas(stream, bytes) {
  const out = []
  let before = null
  let pending = Buffer.alloc(0)
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, chunk])
    for (; pending.length >= bytes; pending = pending.subarray(bytes)) {
      const frame = Buffer.from(pending.subarray(0, bytes))
      let sum = 0
      let changed = 0
      if (before)
        for (let i = 0; i < bytes; i++) {
          const d = Math.abs(frame[i] - before[i])
          sum += d
          if (d > CHANGED) changed++
        }
      out.push({ change: (sum / bytes / 255) * 100, pixels: changed, area: changed / bytes })
      before = frame
    }
  }
  return out
}

async function measureVideo() {
  const { size, fps: own } = probe()
  const fps = opts.fps ? FPS : own
  const { bytes, filter } = grayFilter(size)
  const ffmpeg = spawn(
    'ffmpeg',
    ['-loglevel', 'error', '-i', target, '-vf', `${opts.fps ? `fps=${fps},` : ''}${filter}`, '-f', 'rawvideo', '-'],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  return { fps, first: 0, frames: await deltas(ffmpeg.stdout, bytes) }
}

async function measurePage() {
  const { timeline, stage, close } = await open()
  const cuts = selected(timeline)
  const first = Math.round(cuts[0].start * FPS)
  const last = Math.round(cuts.at(-1).end * FPS)
  const { page } = await stage(timeline.size, (GRAY_WIDTH * 1.5) / timeline.size.width)
  const { bytes, filter } = grayFilter(timeline.size)
  const ffmpeg = spawn(
    'ffmpeg',
    ['-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-', '-vf', filter, '-f', 'rawvideo', '-'],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const measured = deltas(ffmpeg.stdout, bytes)
  for (let frame = first; frame < last; frame++) {
    await page.evaluate((at) => window.demo.seek(at), frame / FPS)
    const png = await page.screenshot({ type: 'png' })
    if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, 'drain')
    if ((frame - first) % FPS === 0) process.stderr.write(`\r${frame - first}/${last - first} frames`)
  }
  ffmpeg.stdin.end()
  const frames = await measured
  process.stderr.write(`\r${last - first}/${last - first} frames\n`)
  await close()
  return { fps: FPS, first, frames, cuts }
}

function analyse({ fps, first, frames, cuts }) {
  const time = (i) => (first + i) / fps
  const still = frames.map((frame, i) => i === 0 || (frame.pixels < STILL_PIXELS && frame.change < STILL_CHANGE))

  const spikes = []
  for (let i = 1; i < frames.length; i++) {
    const beside = Math.max(frames[i - 1].change, frames[i + 1]?.change ?? 0)
    if (frames[i].change >= JUMP_MIN && frames[i].change >= JUMP_RATIO * beside) spikes.push(i)
  }
  const starts = cuts
    ? cuts.map((cut) => Math.round(cut.start * fps) - first)
    : [0, ...spikes.filter((i) => frames[i].area >= CUT_AREA)]
  const shots = starts.map((from, n) => ({ n: cuts ? cuts[n].n : n + 1, from, to: starts[n + 1] ?? frames.length }))
  const shotAt = (i) => shots.findLast((shot) => i >= shot.from)?.n

  const holds = []
  const stalls = []
  for (let i = 1; i < frames.length; i++) {
    if (!still[i]) continue
    let end = i
    while (end < frames.length && still[end]) end++
    const seconds = (end - i + 1) / fps
    const moving = (from) => frames.slice(from, from + 3).every((frame) => frame.change >= MOVING)
    if (seconds >= HOLD_MIN)
      holds.push({ start: time(i - 1), end: time(end), seconds, cut: shotAt(i - 1), dead: seconds >= Number(opts.dead) })
    else if ((end - i) / fps <= STALL_MAX && i >= 4 && end + 3 <= frames.length && moving(i - 3) && moving(end))
      stalls.push({ at: time(i), seconds: (end - i) / fps, cut: shotAt(i) })
    i = end
  }

  const jumps = spikes
    .filter((i) => !starts.includes(i))
    .map((i) => ({ at: time(i), cut: shotAt(i), change: frames[i].change, area: frames[i].area }))

  const rows = shots.map(({ n, from, to }) => {
    const inside = frames.slice(from + 1, to)
    const moves = inside.findIndex((_, i) => !still[from + 1 + i])
    const held = holds.filter((hold) => hold.start < time(to) && hold.end > time(from))
    return {
      n,
      start: time(from),
      end: time(to),
      seconds: (to - from) / fps,
      still: inside.length ? inside.filter((_, i) => still[from + 1 + i]).length / inside.length : 0,
      movesAfter: moves < 0 ? null : (moves + 1) / fps,
      longestHold: Math.max(0, ...held.map((hold) => Math.min(hold.end, time(to)) - Math.max(hold.start, time(from)))),
      peak: Math.max(0, ...inside.map((frame) => frame.change)),
    }
  })

  return {
    fps,
    frames: frames.length,
    duration: frames.length / fps,
    still: still.filter(Boolean).length / frames.length,
    cuts: rows,
    holds,
    stalls,
    jumps,
  }
}

function report(result) {
  const s = (n) => n.toFixed(2)
  const pct = (n) => `${Math.round(n * 100)}%`
  const unit = video ? 'shot' : 'cut'
  const lines = [
    `${s(result.duration)} s  ${Number(result.fps.toFixed(2))} fps  ${result.frames} frames  ${pct(result.still)} still`,
    '',
    `${unit.padStart(4)}   start     end    secs  still  moves after  longest hold  peak`,
    ...result.cuts.map(
      (row) =>
        `${String(row.n).padStart(4)}  ${s(row.start).padStart(6)}  ${s(row.end).padStart(6)}  ${s(row.seconds).padStart(6)}  ${pct(row.still).padStart(5)}  ${(row.movesAfter === null ? '-' : s(row.movesAfter)).padStart(11)}  ${s(row.longestHold).padStart(12)}  ${row.peak.toFixed(1).padStart(4)}`,
    ),
  ]
  const list = (title, entries, line) => {
    lines.push('', entries.length ? title : `${title}: none`, ...entries.map((entry) => `  ${line(entry)}`))
  }
  list(
    `dead holds (${opts.dead} s or more with nothing changing)`,
    result.holds.filter((hold) => hold.dead),
    (hold) => `${s(hold.start)}-${s(hold.end)}  ${s(hold.seconds)} s  ${unit} ${hold.cut}`,
  )
  list(
    `stalls (motion stops for ${STALL_MAX} s or less, then carries on)`,
    result.stalls,
    (stall) => `${s(stall.at)}  ${s(stall.seconds)} s  ${unit} ${stall.cut}`,
  )
  list(
    `jumps (one frame changes ${JUMP_RATIO}x more than the frames either side)`,
    result.jumps,
    (jump) => `${s(jump.at)}  ${unit} ${jump.cut}  change ${jump.change.toFixed(1)}%  area ${pct(jump.area)}`,
  )
  return lines.join('\n')
}

async function motion() {
  needFfmpeg()
  const result = analyse(video ? await measureVideo() : await measurePage())
  console.log(opts.json ? JSON.stringify(result, null, 2) : report(result))
}

async function strip() {
  const span = Number(opts.window)
  const count = Number(opts.frames)
  const thumb = Number(opts.thumb ?? 320)
  const at = opts.at?.split(',').map(Number)
  if (at?.some((t) => !Number.isFinite(t))) fail(`--at ${opts.at}: times are seconds, e.g. 12.4 or 3,12.4`)

  let browser, grab, duration, cuts, step, close
  if (video) {
    needFfmpeg()
    const meta = probe()
    step = 1 / meta.fps
    duration = meta.duration
    if (!at) cuts = selected({ cuts: analyse(await measureVideo()).cuts })
    browser = await launch()
    close = () => browser.close()
    grab = async (t) =>
      execFileSync(
        'ffmpeg',
        ['-loglevel', 'error', '-ss', String(t), '-i', target, '-frames:v', '1', '-vf', `scale=${thumb}:-2`, '-f', 'image2pipe', '-c:v', 'png', '-'],
        { maxBuffer: 1 << 26 },
      )
  } else {
    const opened = await open()
    ;({ browser, close } = opened)
    step = 1 / FPS
    duration = opened.timeline.duration
    if (!at) cuts = selected(opened.timeline)
    const { page } = await opened.stage(opened.timeline.size, thumb / opened.timeline.size.width)
    grab = async (t) => {
      await page.evaluate((to) => window.demo.seek(to), t)
      return page.screenshot({ type: 'png' })
    }
  }

  const strips = at
    ? at.map((t) => ({ name: `at-${t.toFixed(2)}`, title: `${t.toFixed(2)} s`, from: t - span / 2 }))
    : cuts.map((cut) => ({
        name: `${video ? 'shot' : 'cut'}-${String(cut.n).padStart(2, '0')}`,
        title: `${video ? 'shot' : 'cut'} ${cut.n} enters at ${cut.start.toFixed(2)} s`,
        from: cut.start - span / 3,
      }))
  const out = resolve(opts.out ?? (video ? `${target.slice(0, -extname(target).length)}-strips` : join(dir, 'out', 'strips')))
  mkdirSync(out, { recursive: true })
  const last = duration - step
  for (const { name, title, from } of strips) {
    const begin = Math.max(0, Math.min(from, last - span))
    const frames = []
    for (let i = 0; i < count; i++) {
      const t = Math.min(begin + (span * i) / Math.max(1, count - 1), last)
      frames.push({ t, png: await grab(t) })
    }
    const file = join(out, `${name}.png`)
    await board(browser, [{ title, frames }], thumb, Math.min(5, count), file)
    console.log(file)
  }
  await close()
}

async function render() {
  needFfmpeg()
  const { timeline, stage, close } = await open()
  const fps = FPS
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
