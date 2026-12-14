#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ENGINES, PITCHED, SOUNDS, ScoreError, decode, describe, describeFit, master, measure, patternNotes, plan, synthesise, tempos, writeWav } from './audio.mjs'
import { launch } from './browser.mjs'

const USAGE = `usage: demo.mjs <command> <dir|file> [options]
       demo.mjs help [command]

  score     write a starting score.json in the house style or another, one section per role
  audio     write the wav from score.json and measure it against the cuts
  fit       list the tempos whose beats the cuts land on, for music written to a finished video
  info      print the timeline as JSON: size, duration, each cut's start and end
  sheet     write one PNG, three frames per cut (0.3 s in, middle, last)
  strip     write a PNG of closely spaced frames for each cut's entrance, or around --at
  motion    measure the change from frame to frame and list dead holds, stalls and jumps
  render    write the mp4, with the score's sound
  preview   serve the page with a scrubber and a rate slider until interrupted
  lab       serve the sound lab: the score played live beside the picture, every track adjustable

<dir> holds the page and the score. strip, motion and fit also take a video file, such as a
reference clip, and audio a sound or video file to measure.
"demo.mjs help <command>" and "demo.mjs <command> --help" list that command's options.`

const OPTION = {
  page: '--page FILE     page inside <dir> (default page.html)',
  cuts: '--cuts A-B      only these cuts, e.g. 4 or 2-5',
  fps: '--fps N         frame rate (default 30)',
  out: '--out FILE      output file',
}

const STYLES = Object.fromEntries(
  ['house', 'funk', 'deep', 'halftime'].map((name) => [name, JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), `${name}.json`), 'utf8'))]),
)
const rolesOf = (style) =>
  Object.entries(style.roles)
    .map(([role, parts]) => `  ${role.padEnd(8)}${parts}`)
    .join('\n')

const HELP = {
  score: `usage: demo.mjs score <dir> --sections ROLE:BARS[,ROLE:BARS...] [--style NAME]
  Writes <dir>/score.json in a style the human approved, with one section per ROLE:BARS in the
  order given and no sound effects. A role named twice gets a second section, "drop-2". The
  chords repeat every four bars from each section's start. Leaves a score that is already there
  alone. The directory needs no page yet.

${Object.entries(STYLES)
  .map(([name, style]) => `  --style ${name}: ${style.name}, ${style.bpm} bpm\n${rolesOf(style)}`)
  .join('\n\n')}

  --sections LIST e.g. intro:2,lift:2,groove:4,break:6,drop:4,peak:8,light:6,outro:2,tail:4
  --style NAME    ${Object.keys(STYLES).join(' or ')} (default house)`,
  audio: `usage: demo.mjs audio <dir|file> [options]
  Renders <dir>/score.json to a wav and prints what it measures: loudness, peak, each band's share
  of the energy, each section's time and level, every stretch of silence, and for each cut the
  beat it enters on and the nearest hit. A hit is a rise of 6 dB or more over the 40 ms before
  it, timed to 5 ms. The directory needs no page yet: the section times are what the cuts get
  written to.
  Given a sound or video file in place of the directory, measures that file.

  --video FILE    take the cuts from this video's hard cuts, and write a copy of it with the sound
  --json          print the measures as JSON
  ${OPTION.page}
  ${OPTION.out} (default <dir>/out/audio.wav)`,
  fit: `usage: demo.mjs fit <dir|video> [options]
  For a video whose cuts already exist: lists the tempos whose beats the cut entrances fall
  closest to, best first, then each cut's beat at the best tempo and how far to move it to land.
  A video file's hard cuts stand in for cuts, and its jumps are listed as moments to mark.

  --bpm A-B       tempos to try, or one tempo to see its table (default 80-140)
  --at T[,T...]   fit these times in place of the entrances: a video whose cuts dissolve or slide
                  has few hard cuts to find
  --json          print the fits as JSON
  ${OPTION.page}`,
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
  Writes the mp4. With a score.json beside the page it renders the score first and gives the
  video that sound. An interrupted render leaves the previous file whole.

  ${OPTION.page}
  ${OPTION.cuts}
  ${OPTION.fps}
  --audio FILE    use this sound file in place of the score, such as a track bounced from a DAW
  --silent        leave the sound out
  --scale N       output pixels per stage pixel (default 1; 0.5 drafts, 2 turns 1920x1080 into 4K)
  ${OPTION.out} (default <dir>/out/demo.mp4)`,
  preview: `usage: demo.mjs preview <dir> [options]
  Serves the page with a scrubber and a rate slider until interrupted, and prints its URL.
  Plays <dir>/out/audio.wav with the picture when the audio command has written one.

  ${OPTION.page}
  --port N        port (default 4400)`,
  lab: `usage: demo.mjs lab <dir> [options]
  Serves the sound lab until interrupted, and prints its URL. The lab plays <dir>/score.json in the
  browser, looping any run of its sections, with the page beside it seeked to the sound. Each
  track has mute, solo, level, room, echo and duck; each pitched track also takes an octave, a
  repeat for long notes and one of ten instruments with its own sliders: organ, FM, plucked
  string, mallet, piano, voices, bowed glass, wavefolder, sine bass or reed organ. Record takes
  what the keyboard plays over the loop as notes on the chosen track, or on a new part. One
  button plays every track as the score has it, to compare. Changes are kept as a draft in
  <dir>/lab.json until "Write to the score" moves them into score.json, where audio and render
  play them. The directory needs no page: a cue timed by a cut the picture lacks stays silent.

  ${OPTION.page}
  --video FILE    show this video beside the sound in place of the page, its hard cuts timing the cues
  --apply         write the draft into score.json and exit, as the lab's button does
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
    audio: { type: 'string' },
    silent: { type: 'boolean', default: false },
    video: { type: 'string' },
    bpm: { type: 'string', default: '80-140' },
    sections: { type: 'string' },
    style: { type: 'string', default: 'house' },
    apply: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

const COMMANDS = { score, audio, fit, info, sheet, strip, motion, render, preview, lab }
const NEEDS_NO_PAGE = ['score', 'audio', 'lab']
const READS_A_FILE = ['audio', 'fit', 'strip', 'motion']
const [command, targetArg] = positionals[0] === 'help' ? positionals.slice(1) : positionals
if (opts.help || positionals[0] === 'help') {
  if (command && !HELP[command]) usage()
  console.log(HELP[command] ?? USAGE)
  process.exit(0)
}
if (!COMMANDS[command] || !targetArg) usage()

const target = resolve(targetArg)
const video = existsSync(target) && statSync(target).isFile()
if (video && !READS_A_FILE.includes(command))
  fail(`${command} takes a directory holding ${opts.page}; only ${READS_A_FILE.join(', ')} read a file`)
const dir = video ? dirname(target) : target
const paged = existsSync(join(dir, opts.page))
if (!video && !paged && !NEEDS_NO_PAGE.includes(command)) fail(`no ${opts.page} in ${dir}`)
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
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
}

function usage() {
  console.error(USAGE)
  process.exit(2)
}

function fail(message) {
  console.error(message)
  process.exit(2)
}

function wrong(message) {
  console.error(message)
  process.exit(1)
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

function probe(file = target) {
  try {
    const { streams, format } = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate:format=duration', '-of', 'json', file],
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
    fail(`${file} is not a video ffprobe can read`)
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

async function measureVideo(file = target) {
  const { size, fps: own } = probe(file)
  const fps = opts.fps ? FPS : own
  const { bytes, filter } = grayFilter(size)
  const ffmpeg = spawn(
    'ffmpeg',
    ['-loglevel', 'error', '-i', file, '-vf', `${opts.fps ? `fps=${fps},` : ''}${filter}`, '-f', 'rawvideo', '-'],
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

// Nested lists of notes stay one to a line, so a pattern reads as its bars.
function pretty(value, pad = '') {
  const flat = JSON.stringify(value)
  if (typeof value !== 'object' || value === null || flat.length <= 96) return flat
  const inner = `${pad}  `
  const rows = Array.isArray(value)
    ? value.map((item) => pretty(item, inner))
    : Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${pretty(item, inner)}`)
  const [open, close] = Array.isArray(value) ? '[]' : '{}'
  return `${open}\n${rows.map((row) => inner + row).join(',\n')}\n${pad}${close}`
}

function score() {
  const file = join(dir, 'score.json')
  if (existsSync(file)) wrong(`${file} is already there: move it aside to start a new one`)
  const style = STYLES[opts.style]
  if (!style) fail(`--style takes ${Object.keys(STYLES).join(' or ')}, not ${JSON.stringify(opts.style)}`)
  const count = {}
  const sections = (opts.sections ?? '').split(',').map((part) => {
    const [role, bars] = part.split(':')
    if (!Object.hasOwn(style.roles, role) || !/^[1-9]\d*$/.test(bars ?? ''))
      fail(`--sections takes ROLE:BARS[,ROLE:BARS...], not ${JSON.stringify(part)}\n${opts.style} roles:\n${rolesOf(style)}`)
    count[role] = (count[role] ?? 0) + 1
    return { name: count[role] > 1 ? `${role}-${count[role]}` : role, bars: Number(bars), role }
  })
  const tracks = style.tracks.flatMap(({ roles, patterns, ...track }) => {
    const used = {}
    const play = {}
    for (const section of sections) {
      const name = roles[section.role]
      if (!name) continue
      const pattern = patterns[name]
      if (!pattern.ends) {
        used[name] = pattern
        play[section.name] = name
        continue
      }
      // A pattern that ends its section, such as a roll into a drop, is moved against the section's last bar.
      const shift = (section.bars - pattern.bars) * 4
      const fitted = `${name}-${section.bars}`
      used[fitted] = {
        bars: section.bars,
        notes: pattern.notes.filter(([at]) => at + shift >= 0).map(([at, ...note]) => [at + shift, ...note]),
      }
      play[section.name] = fitted
    }
    return Object.keys(play).length ? [{ ...track, patterns: used, play }] : []
  })
  mkdirSync(dir, { recursive: true })
  // A style's own swing and loudness target go into the score; one without them leaves the defaults.
  const { name, roles, tracks: parts, ...whole } = style
  writeFileSync(file, `${pretty({ ...whole, sections: sections.map(({ name, bars }) => ({ name, bars })), tracks, sfx: [] })}\n`)
  console.log(file)
}

function readScore() {
  const file = join(dir, 'score.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    wrong(`score.json: ${error.message}`)
  }
}

async function soundtrack(browser, score, shape) {
  let planned
  try {
    planned = plan(score, shape)
  } catch (error) {
    if (!(error instanceof ScoreError)) throw error
    wrong(error.message)
  }
  const channels = await synthesise(browser, planned)
  master(channels, planned.lufs)
  return { planned, channels }
}

function soundFile() {
  const file = join(dir, 'out', 'audio.wav')
  mkdirSync(dirname(file), { recursive: true })
  return file
}

function dub(clip, sound, seconds) {
  const file = join(dirname(sound), `${basename(clip, extname(clip))}-sound.mp4`)
  const part = `${file}.${process.pid}.part.mp4`
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', clip, '-i', sound,
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', 'apad', '-c:a', 'aac', '-b:a', '256k',
    '-t', String(seconds), '-movflags', '+faststart', '-bitexact', part,
  ])
  renameSync(part, file)
  return file
}

async function audio() {
  needFfmpeg()
  const print = (result) => console.log(opts.json ? JSON.stringify(result, null, 2) : describe(result))
  if (video) {
    let channels
    try {
      channels = decode(target)
    } catch {
      fail(`${target} has no sound ffmpeg can read`)
    }
    print(measure(channels))
    return
  }
  const score = readScore()
  if (!score) fail(`no score.json in ${dir}`)
  const clip = opts.video && resolve(opts.video)
  let browser, close, shape
  if (clip) {
    const { cuts, duration } = analyse(await measureVideo(clip))
    shape = { cuts, duration }
  } else if (paged) {
    const opened = await open()
    ;({ browser, close } = opened)
    shape = { cuts: opened.timeline.cuts, duration: opened.timeline.duration }
  }
  if (!browser) {
    browser = await launch()
    close = () => browser.close()
  }
  const { planned, channels } = await soundtrack(browser, score, shape)
  await close()
  const file = outFile('audio.wav')
  writeWav(file, channels)
  const result = { file, ...measure(channels, { cuts: shape?.cuts, planned }) }
  if (clip) result.video = dub(clip, file, shape.duration)
  if (!opts.json) console.log([file, result.video].filter(Boolean).join('\n'))
  print(result)
}

async function fit() {
  const [from, to = from] = opts.bpm.split('-').map(Number)
  if (!(from > 0) || !(to >= from)) fail(`--bpm ${opts.bpm}: a tempo or a range, e.g. 112 or 90-130`)
  let starts = opts.at?.split(',').map(Number)
  if (starts?.some((t) => !Number.isFinite(t))) fail(`--at ${opts.at}: times are seconds, e.g. 12.4 or 3,12.4`)
  let jumps = []
  if (!starts && video) {
    needFfmpeg()
    const shots = analyse(await measureVideo())
    starts = shots.cuts.map((shot) => shot.start)
    jumps = shots.jumps
  } else if (!starts) {
    const { timeline, close } = await open()
    await close()
    starts = timeline.cuts.map((cut) => cut.start)
  }
  const fits = tempos(starts, from, to)
  if (opts.json) {
    console.log(JSON.stringify({ starts, fits: fits.slice(0, 5), jumps }, null, 2))
    return
  }
  console.log(describeFit(fits, starts, opts.at ? 'time' : video ? 'shot' : 'cut'))
  if (jumps.length)
    console.log(['', 'jumps inside a shot, each a moment a sound effect can mark', ...jumps.map((jump) => `  ${jump.at.toFixed(2)}  shot ${jump.cut}`)].join('\n'))
}

async function render() {
  needFfmpeg()
  let sound = opts.audio && !opts.silent ? resolve(opts.audio) : null
  if (sound && !existsSync(sound)) fail(`--audio ${opts.audio}: no such file`)
  const score = sound || opts.silent ? null : readScore()
  const { browser, timeline, stage, close } = await open()
  const fps = FPS
  if (score) {
    const { channels } = await soundtrack(browser, score, { cuts: timeline.cuts, duration: timeline.duration })
    sound = soundFile()
    writeWav(sound, channels)
  }
  const { page } = await stage(timeline.size, Number(opts.scale))
  const cuts = selected(timeline)
  const first = Math.round(cuts[0].start * fps)
  const last = Math.round(cuts.at(-1).end * fps)
  const seconds = (last - first) / fps
  const file = outFile('demo.mp4')
  const part = `${file}.${process.pid}.part.mp4`
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
      ...(sound ? ['-ss', String(first / fps), '-i', sound] : []),
      '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
      // apad carries a score shorter than the picture to the end; the fade stops a longer one without a click.
      ...(sound ? ['-af', `apad,afade=t=out:st=${seconds - 0.05}:d=0.05`, '-c:a', 'aac', '-b:a', '256k', '-t', String(seconds)] : []),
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

const LAB_FILES = { '/': 'lab.html', '/_synth.js': 'synth.js', '/_instruments.js': 'instruments.js', '/_player.js': 'player.js' }

function labPlan(cuts) {
  const score = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'))
  // A cue waits on its cut: with no page, or a video without that cut, it stays silent here.
  const sfx = (score.sfx ?? []).filter((cue) => cue.cut === undefined || cuts?.some((cut) => cut.n === cue.cut))
  const planned = plan({ ...score, sfx }, { cuts })
  const taken = {}
  const tracks = planned.tracks.map((track, i) => {
    taken[track.name] = (taken[track.name] ?? 0) + 1
    const settings = [track.sound, track.params ?? null, track.octave, track.repeat, score.tracks[i].gain ?? 0, track.reverb, track.delay, track.duck]
    return {
      ...track,
      name: taken[track.name] > 1 ? `${track.name} ${taken[track.name]}` : track.name,
      pitched: PITCHED.includes(track.sound),
      // A draft holds this beside a track's changes, which are dropped once the score's track differs.
      base: JSON.stringify(settings),
    }
  })
  return { score, planned: { ...planned, tracks, silent: (score.sfx ?? []).length - sfx.length } }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const near = (x, places) => Math.round(x * 10 ** places) / 10 ** places

// A section's notes as one pattern as long as the section, so recorded notes can join them.
function flatten(track, section, meter) {
  const patterns = track.patterns ?? {}
  const play = track.play ?? Object.keys(patterns)[0]
  const names = [].concat((typeof play === 'string' || Array.isArray(play) ? play : play?.[section.name]) ?? [])
  const total = section.bars * meter
  const notes = []
  for (let at = 0, turn = 0; names.length && at < total; turn++) {
    const pattern = patterns[names[turn % names.length]]
    const beats = (pattern.bars ?? 1) * meter
    for (const note of patternNotes(pattern, beats, SOUNDS[track.sound].pitch ?? 'C4', track.name))
      if (at + note.at < total) notes.push([at + note.at, note.midi, note.length, note.level])
    at += beats
  }
  return notes
}

function addTakes(track, takes, planned) {
  for (const [name, recorded] of Object.entries(takes ?? {})) {
    const section = planned.sections.find((one) => one.name === name)
    if (!recorded.length) continue
    if (!section) throw new ScoreError(`lab.json: ${track.name} has notes for a section the score lacks, ${name}`)
    if (recorded.some((note) => !Array.isArray(note) || note.length !== 4 || !note.every(Number.isFinite))) throw new ScoreError(`lab.json: ${track.name} has a recorded note that is not four numbers`)
    const notes = [...flatten(track, section, planned.meter), ...recorded]
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .map(([at, midi, length, level]) => [near(at, 3), NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1), near(length, 3), near(level, 2)])
    if (typeof track.play !== 'object' || Array.isArray(track.play) || !track.play) {
      const everywhere = track.play ?? Object.keys(track.patterns ?? {})[0]
      track.play = everywhere === undefined ? {} : Object.fromEntries(planned.sections.map((one) => [one.name, everywhere]))
    }
    track.patterns = { ...track.patterns, [`${name} take`]: { bars: section.bars, notes } }
    track.play[name] = `${name} take`
  }
}

// Moves the lab's draft into score.json: a new part becomes a track at the end, a changed track
// keeps its notes and gains the recorded ones. A draft made on a track the score has since
// changed stays in lab.json.
function writePicks() {
  const file = join(dir, 'score.json')
  const draft = join(dir, 'lab.json')
  const text = readFileSync(file, 'utf8')
  const { score, planned } = labPlan()
  const held = existsSync(draft) ? JSON.parse(readFileSync(draft, 'utf8')) : {}
  const picks = held.tracks ?? {}
  const changed = []
  const taken = new Set(planned.tracks.map((track) => track.name))
  for (const part of held.parts ?? []) {
    if (typeof part.name !== 'string' || !part.name || taken.has(part.name)) throw new ScoreError(`lab.json: a new part needs a name no track has, not ${JSON.stringify(part.name)}`)
    if (!Object.hasOwn(SOUNDS, part.sound)) throw new ScoreError(`lab.json: ${part.name} has no sound named ${JSON.stringify(part.sound)}`)
    taken.add(part.name)
    score.tracks.push({ name: part.name, sound: part.sound, gain: -12, reverb: 0.2, delay: 0, duck: 0, patterns: {}, play: {} })
    planned.tracks.push({ name: part.name, reverb: 0.2, delay: 0, duck: 0, base: 'new' })
  }
  planned.tracks.forEach((track, i) => {
    const pick = picks[track.name]
    if (pick?.base !== track.base) return
    for (const key of ['octave', 'repeat', 'trim', 'reverb', 'delay', 'duck'])
      if (pick[key] !== undefined && !Number.isFinite(pick[key])) throw new ScoreError(`lab.json: ${track.name} ${key} is not a number`)
    const { name, sound, params, octave, repeat, gain, ...rest } = score.tracks[i]
    const voiced = Object.hasOwn(ENGINES, pick.engine) ? { sound: pick.engine, params: pick.params?.[pick.engine] ?? {} } : { sound, ...(params && { params }) }
    score.tracks[i] = {
      ...(name !== undefined && { name }),
      ...voiced,
      ...(pick.octave && { octave: pick.octave }),
      ...(pick.repeat && { repeat: pick.repeat }),
      gain: Math.round(((gain ?? 0) + (pick.trim ?? 0)) * 10) / 10,
      ...rest,
      reverb: pick.reverb ?? track.reverb,
      delay: pick.delay ?? track.delay,
      duck: pick.duck ?? track.duck,
    }
    addTakes(score.tracks[i], pick.takes, planned)
    changed.push(track.name)
  })
  if (!changed.length) return changed
  plan({ ...score, sfx: [] })
  const shapes = [pretty, (value) => JSON.stringify(value, null, 1), (value) => JSON.stringify(value, null, 2), JSON.stringify]
  const shape = shapes.find((one) => one(JSON.parse(text)) === text.trimEnd()) ?? pretty
  writeFileSync(`${file}.part`, `${shape(score)}\n`)
  renameSync(`${file}.part`, file)
  const stale = Object.fromEntries(Object.entries(picks).filter(([name]) => !changed.includes(name)))
  if (Object.keys(stale).length) writeFileSync(draft, JSON.stringify({ ...held, parts: [], tracks: stale }, null, 2))
  else rmSync(draft)
  return changed
}

async function lab() {
  if (!readScore()) fail(`no score.json in ${dir}`)
  if (opts.apply) {
    try {
      const changed = writePicks()
      console.log(changed.length ? `${join(dir, 'score.json')}\n${changed.join(', ')}` : 'lab.json holds no change to the score as it is now')
    } catch (error) {
      wrong(error.message)
    }
    return
  }
  const here = dirname(fileURLToPath(import.meta.url))
  const draft = join(dir, 'lab.json')
  const clip = opts.video && resolve(opts.video)
  if (clip) needFfmpeg()
  const shot = clip ? analyse(await measureVideo(clip)) : null
  const server = createServer(async (req, res) => {
    const head = (type) => ({ 'content-type': type ?? 'application/octet-stream', 'cache-control': 'no-store' })
    const send = (status, body = '', type = 'text/plain') => res.writeHead(status, head(type)).end(body)
    const json = (value) => send(200, JSON.stringify(value), TYPES['.json'])
    const hosts = ['127.0.0.1', 'localhost'].map((name) => `${name}:${server.address().port}`)
    // A page on another site can reach a local port: by its Host, a name rebound to this
    // address, and by its Origin, a form or fetch posting here.
    if (!hosts.includes(req.headers.host)) return send(403, 'forbidden')
    const url = new URL(req.url, 'http://x')
    const path = decodeURIComponent(url.pathname)
    if (path === '/favicon.ico') return send(204)
    try {
      if (req.method === 'POST') {
        const local = hosts.some((host) => req.headers.origin === `http://${host}`)
        if (!['/_lab.json', '/_apply'].includes(path) || !local || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) return send(403, 'forbidden')
        let body = ''
        for await (const chunk of req) {
          body += chunk
          if (body.length > 1 << 20) return send(413, 'too large')
        }
        try {
          JSON.parse(body)
        } catch {
          return send(400, 'not JSON')
        }
        if (path === '/_apply') return json(writePicks())
        writeFileSync(`${draft}.part`, body)
        renameSync(`${draft}.part`, draft)
        return send(204)
      }
      if (LAB_FILES[path]) return send(200, readFileSync(join(here, LAB_FILES[path])), TYPES[extname(LAB_FILES[path])])
      if (path === '/_lab.json') return send(200, existsSync(draft) ? readFileSync(draft) : '{}', TYPES['.json'])
      if (path === '/_info.json')
        return json({ name: dir.split(sep).slice(-2).join('/'), page: !clip && paged ? opts.page : null, video: Boolean(clip), cuts: shot?.cuts, duration: shot?.duration })
      if (path === '/_plan.json') {
        const starts = url.searchParams.get('cuts')
        return json(labPlan(starts ? starts.split(',').map((start, i) => ({ n: i + 1, start: Number(start) })) : shot?.cuts).planned)
      }
      const file = path === '/_video' && clip ? clip : resolve(dir, `.${path}`)
      if ((file !== clip && !file.startsWith(dir + sep)) || !existsSync(file) || !statSync(file).isFile()) return send(404, 'not found')
      const size = statSync(file).size
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
      const from = range ? Number(range[1]) : 0
      const to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (from > to) return send(416, 'no such range')
      res.writeHead(range ? 206 : 200, { ...head(TYPES[extname(file)]), 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range && { 'content-range': `bytes ${from}-${to}/${size}` }) })
      createReadStream(file, { start: from, end: to }).pipe(res)
    } catch (error) {
      send(error instanceof ScoreError ? 422 : 500, error.message)
    }
  })
  server.listen(Number(opts.port), '127.0.0.1')
  await once(server, 'listening')
  console.log(`http://127.0.0.1:${server.address().port}/`)
}

await COMMANDS[command]()
