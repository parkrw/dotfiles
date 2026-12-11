#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const DEMO = join(dirname(fileURLToPath(import.meta.url)), 'demo.mjs')
const WIDTH = 320
const HEIGHT = 180

const PAGE = `<!doctype html>
<script src="/_player.js"></script>
<style>
  .box { position: absolute; top: 0; left: 0; width: 20px; height: 100%; background: #f00; animation: slide 1s linear; }
  @keyframes slide { to { left: 300px; } }
  .blue { background: #00f; }
</style>
<main class="stage" data-size="${WIDTH}x${HEIGHT}">
  <section class="cut" data-duration="1"><div class="box"></div></section>
  <section class="cut blue" data-duration="2" data-rate="2"></section>
</main>`

function project(page = PAGE) {
  const dir = mkdtempSync(join(tmpdir(), 'demo-video-'))
  writeFileSync(join(dir, 'page.html'), page)
  return dir
}

const demo = (...args) => spawnSync('node', [DEMO, ...args], { encoding: 'utf8' })

function ok(...args) {
  const run = demo(...args)
  assert.equal(run.status, 0, run.stderr)
  return run.stdout.trim()
}

function pixel(file, frame, x, y = HEIGHT / 2) {
  const raw = execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 1 << 26 },
  )
  const at = (y * WIDTH + x) * 3
  const [r, g, b] = raw.subarray(at, at + 3)
  if (r > 150 && g < 90 && b < 90) return 'red'
  if (b > 150 && r < 90 && g < 90) return 'blue'
  if (r < 60 && g < 60 && b < 60) return 'black'
  return `rgb(${r},${g},${b})`
}

const probe = (file) =>
  execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  ).trim()

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('info lays cuts end to end, a rate above 1 shortening its cut', () => {
  const timeline = JSON.parse(ok('info', project()))
  assert.deepEqual(timeline.size, { width: WIDTH, height: HEIGHT })
  assert.equal(timeline.duration, 2)
  assert.deepEqual(
    timeline.cuts.map(({ n, start, end }) => ({ n, start, end })),
    [
      { n: 1, start: 0, end: 1 },
      { n: 2, start: 1, end: 2 },
    ],
  )
})

test('a frame shows each CSS animation at that frame\'s time, and the cut that owns it', () => {
  const file = ok('render', project(), '--fps', '10')
  assert.equal(probe(file), `${WIDTH},${HEIGHT},20`)
  assert.equal(pixel(file, 0, 10), 'red')
  assert.equal(pixel(file, 0, 160), 'black')
  assert.equal(pixel(file, 5, 160), 'red')
  assert.equal(pixel(file, 5, 10), 'black')
  assert.equal(pixel(file, 9, 280), 'red')
  assert.equal(pixel(file, 10, 160), 'blue')
  assert.equal(pixel(file, 19, 280), 'blue')
})

test('data-hold keeps a cut on screen under the next one, its animations at their end', () => {
  const held = (hold) =>
    PAGE.replace('data-duration="1"', `data-duration="1" ${hold}`).replace(
      '.blue { background: #00f; }',
      '.blue { background: #00f; right: 50%; }',
    )
  const file = ok('render', project(held('data-hold="0.5"')), '--fps', '10')
  assert.equal(pixel(file, 12, 80), 'blue')
  assert.equal(pixel(file, 12, 310), 'red')
  assert.equal(pixel(file, 16, 310), 'black')
  const unheld = ok('render', project(held('')), '--fps', '10')
  assert.equal(pixel(unheld, 12, 310), 'black')
})

test('a canvas drawn from onSeek shows each cut at its own authored time', () => {
  const canvas = PAGE.replace('<div class="box"></div>', '<canvas width="320" height="180"></canvas>').replace(
    '</main>',
    `</main><script>
      demo.onSeek((time, cuts) => {
        const g = document.querySelector('canvas').getContext('2d')
        g.clearRect(0, 0, 320, 180)
        g.fillStyle = '#f00'
        g.fillRect(cuts[0].local * 300, 0, 20, 180)
        if (cuts[1].on) document.querySelector('.blue').style.left = cuts[1].local * 80 + 'px'
      })
    </script>`,
  )
  const file = ok('render', project(canvas), '--fps', '10')
  assert.equal(pixel(file, 0, 10), 'red')
  assert.equal(pixel(file, 5, 160), 'red')
  assert.equal(pixel(file, 5, 10), 'black')
  assert.equal(pixel(file, 15, 60), 'black')
  assert.equal(pixel(file, 15, 100), 'blue')
})

test('two renders of one page are the same bytes', () => {
  const dir = project()
  const first = sha(ok('render', dir, '--fps', '10', '--out', join(dir, 'a.mp4')))
  const second = sha(ok('render', dir, '--fps', '10', '--out', join(dir, 'b.mp4')))
  assert.equal(first, second)
})

test('a render stopped midway leaves the previous video whole', async () => {
  const dir = project(PAGE.replace('data-duration="2"', 'data-duration="40"'))
  const file = ok('render', dir, '--fps', '5', '--cuts', '1')
  const before = sha(file)
  const child = spawn('node', [DEMO, 'render', dir, '--fps', '30'], { stdio: 'ignore' })
  await new Promise((resolve) => setTimeout(resolve, 2500))
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('exit', resolve))
  assert.equal(sha(file), before)
  assert.deepEqual(readdirSync(dirname(file)).filter((name) => name.includes('.part.')), [])
})

test('--scale sets output pixels per stage pixel', () => {
  const file = ok('render', project(), '--fps', '5', '--scale', '0.5')
  assert.equal(probe(file), `${WIDTH / 2},${HEIGHT / 2},10`)
})

test('--cuts renders only the named cut', () => {
  const file = ok('render', project(), '--fps', '10', '--cuts', '2')
  assert.equal(probe(file), `${WIDTH},${HEIGHT},10`)
  assert.equal(pixel(file, 0, 160), 'blue')
})

test('a missing image fails the run and names the file', () => {
  const broken = PAGE.replace('<div class="box"></div>', '<img src="captured/gone.png">')
  const run = demo('render', project(broken))
  assert.equal(run.status, 1)
  assert.match(run.stderr, /captured\/gone\.png/)
})

test('a cut with no duration fails the run and names the cut', () => {
  const run = demo('info', project(PAGE.replace(' data-duration="1"', '')))
  assert.equal(run.status, 1)
  assert.match(run.stderr, /cut 1: data-duration/)
})

test('sheet writes one PNG, three frames wide', () => {
  const file = ok('sheet', project(), '--thumb', '160')
  const png = readFileSync(file)
  assert.equal(png.readUInt32BE(16), 12 * 2 + 160 * 3 + 8 * 2)
})
