#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ENGINES, SOUNDS, plan } from './audio.mjs'
import { launch } from './browser.mjs'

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
  const dir = mkdtempSync(join(tmpdir(), 'video-engine-'))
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

test('help lists the commands, and a command\'s options without a directory', () => {
  const all = demo('help')
  assert.equal(all.status, 0)
  assert.match(all.stdout, /^ {2}motion /m)
  const one = demo('strip', '--help')
  assert.equal(one.status, 0)
  assert.match(one.stdout, /--window S/)
  assert.equal(demo('help', 'nope').status, 2)
})

const HELD = PAGE.replace('data-duration="2" data-rate="2"', 'data-duration="3"')
const motion = (...args) => JSON.parse(ok('motion', ...args, '--json'))
const slide = (keyframes) => PAGE.replace('to { left: 300px; }', keyframes)

test('motion reports a cut that never changes as a dead hold, and nothing else', () => {
  const { holds, stalls, jumps } = motion(project(HELD))
  assert.deepEqual(holds, [{ start: 1, end: 4, seconds: 3, cut: 2, dead: true }])
  assert.deepEqual(stalls, [])
  assert.deepEqual(jumps, [])
  assert.deepEqual(motion(project(HELD), '--dead', '5').holds.map((hold) => hold.dead), [false])
})

test('motion reports a move that stops for three frames as a stall', () => {
  const { stalls, jumps } = motion(project(slide('40% { left: 120px; } 50% { left: 120px; } to { left: 300px; }')))
  assert.deepEqual(stalls.map(({ at, cut }) => ({ at: at.toFixed(2), cut })), [{ at: '0.43', cut: 1 }])
  assert.deepEqual(jumps, [])
})

test('motion reports a box that skips ahead in one frame as a jump', () => {
  const { stalls, jumps } = motion(project(slide('49.99% { left: 30px; } 50% { left: 180px; } to { left: 210px; }')))
  assert.deepEqual(jumps.map(({ at, cut }) => ({ at, cut })), [{ at: 0.5, cut: 1 }])
  assert.deepEqual(stalls, [])
})

test('motion reads a video file, splitting it at its hard cut', () => {
  const file = ok('render', project(HELD))
  const { cuts, holds } = motion(file)
  assert.deepEqual(cuts.map(({ n, start, end }) => ({ n, start, end })), [
    { n: 1, start: 0, end: 1 },
    { n: 2, start: 1, end: 4 },
  ])
  assert.deepEqual(holds.map(({ start, end, cut, dead }) => ({ start, end, cut, dead })), [{ start: 1, end: 4, cut: 2, dead: true }])
})

const width = (file) => readFileSync(file).readUInt32BE(16)

test('strip writes a PNG per cut entrance, five frames to a row', () => {
  const dir = project()
  const files = ok('strip', dir).split('\n')
  assert.deepEqual(files, [join(dir, 'out', 'strips', 'cut-01.png'), join(dir, 'out', 'strips', 'cut-02.png')])
  for (const file of files) assert.equal(width(file), 12 * 2 + 320 * 5 + 8 * 4)
})

test('strip --at writes a PNG around that time, from a page or a video file', () => {
  const dir = project()
  const fromPage = ok('strip', dir, '--at', '0.5', '--frames', '3', '--thumb', '100')
  assert.equal(fromPage, join(dir, 'out', 'strips', 'at-0.50.png'))
  assert.equal(width(fromPage), 12 * 2 + 100 * 3 + 8 * 2)
  const video = ok('render', dir, '--fps', '10')
  const fromVideo = ok('strip', video, '--at', '1.2', '--frames', '3', '--thumb', '100')
  assert.equal(fromVideo, join(dir, 'out', 'demo-strips', 'at-1.20.png'))
  assert.equal(width(fromVideo), 12 * 2 + 100 * 3 + 8 * 2)
})

const SCORE = {
  bpm: 120,
  sections: [{ name: 'a', bars: 1 }],
  tracks: [{ sound: 'kick', patterns: { four: { steps: 'x...x...x...x...' } } }],
  sfx: [{ sound: 'impact', cut: 2 }],
}

function scored(score = SCORE, page = PAGE) {
  const dir = project(page)
  writeFileSync(join(dir, 'score.json'), JSON.stringify(score))
  return dir
}

const audio = (...args) => JSON.parse(ok('audio', ...args, '--json'))
const near = (actual, expected, within) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`)

const streams = (file) =>
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .sort()

function peaks(file, windows) {
  const wav = readFileSync(file)
  return windows.map(([from, to]) => {
    let top = 0
    for (let i = Math.round(from * 48000) * 2; i < Math.round(to * 48000) * 2; i++)
      top = Math.max(top, Math.abs(wav.readIntLE(44 + i * 3, 3)) / 8388607)
    return top
  })
}

test('audio plays each step on its beat and a cue on its cut\'s entrance', () => {
  const { file, hits, cuts, sections } = audio(scored())
  assert.deepEqual(hits.map((hit) => Number(hit.at.toFixed(2))), [0, 0.5, 1, 1.5])
  assert.deepEqual(cuts.map(({ n, bar, beat }) => ({ n, bar, beat })), [
    { n: 1, bar: 1, beat: 1 },
    { n: 2, bar: 1, beat: 3 },
  ])
  for (const cut of cuts) {
    near(cut.off, 0, 1e-9)
    near(cut.hit, 0, 0.005)
  }
  assert.deepEqual(sections.map(({ name, start, end }) => ({ name, start, end })), [{ name: 'a', start: 0, end: 2 }])
  const [kick, rest, impact] = peaks(file, [[0, 0.1], [0.4, 0.49], [1, 1.1]])
  assert.ok(kick > 0.2 && impact > 0.2 && rest < kick / 4, `kick ${kick}, rest ${rest}, impact ${impact}`)
})

test('audio needs no page, and two renders of one score are the same bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'video-engine-'))
  writeFileSync(join(dir, 'score.json'), JSON.stringify({ ...SCORE, sfx: [{ sound: 'whoosh', bar: 1, beat: 3 }] }))
  const first = sha(audio(dir).file)
  assert.equal(sha(audio(dir).file), first)
})

test('audio reaches the loudness the score asks for, as ffmpeg measures it', () => {
  const pad = { sound: 'pad', patterns: { am: { bars: 2, notes: [[0, ['A3', 'C4', 'E4'], 8]] } } }
  const { file, lufs } = audio(scored({ bpm: 120, lufs: -20, sections: [{ name: 'a', bars: 2 }], tracks: [pad] }))
  near(lufs, -20, 0.1)
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' })
  near(Number(/I:\s+(-[\d.]+) LUFS/.exec(run.stderr.slice(run.stderr.lastIndexOf('Summary')))[1]), -20, 0.2)
})

test('every sound can be heard, as a cue', () => {
  const names = Object.keys(SOUNDS)
  const { file } = audio(scored({ bpm: 120, sfx: names.map((sound, i) => ({ sound, at: i * 3 + 2, reverb: 0 })) }))
  const heard = peaks(file, names.map((_, i) => [i * 3 + 0.5, i * 3 + 3.4]))
  assert.deepEqual(names.filter((_, i) => heard[i] < 0.01), [])
})

test('render gives the video the score\'s sound, the same bytes each time', () => {
  const dir = scored()
  const file = ok('render', dir, '--fps', '10', '--out', join(dir, 'a.mp4'))
  assert.deepEqual(streams(file), ['audio', 'video'])
  assert.equal(probe(file), `${WIDTH},${HEIGHT},20`)
  near(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })), 2, 0.05)
  assert.equal(sha(ok('render', dir, '--fps', '10', '--out', join(dir, 'b.mp4'))), sha(file))
  assert.deepEqual(streams(ok('render', dir, '--fps', '10', '--silent')), ['video'])
})

test('render --audio uses that file in place of the score', () => {
  const dir = scored()
  const track = audio(dir).file
  const plain = project()
  assert.deepEqual(streams(ok('render', plain, '--fps', '10', '--audio', track)), ['audio', 'video'])
  assert.equal(demo('render', plain, '--audio', join(plain, 'gone.wav')).status, 2)
})

test('audio --video takes its cuts from the video and writes a copy with the sound', () => {
  const clip = ok('render', project(HELD))
  const { cuts, video } = audio(scored(), '--video', clip)
  assert.deepEqual(cuts.map(({ n, start }) => ({ n, start })), [
    { n: 1, start: 0 },
    { n: 2, start: 1 },
  ])
  near(cuts[1].hit, 0, 0.005)
  assert.deepEqual(streams(video), ['audio', 'video'])
})

const fresh = () => join(mkdtempSync(join(tmpdir(), 'video-engine-')), 'new')

test('score writes the house style with one section per role, and audio plays it loudest in the drop', () => {
  const dir = fresh()
  assert.equal(ok('score', dir, '--sections', 'intro:2,break:4,drop:4,break:3'), join(dir, 'score.json'))
  const { sections } = audio(dir)
  assert.deepEqual(sections.map(({ name, bars }) => ({ name, bars })), [
    { name: 'intro', bars: 2 },
    { name: 'break', bars: 4 },
    { name: 'drop', bars: 4 },
    { name: 'break-2', bars: 3 },
  ])
  near(sections[0].end, 3.75, 1e-9)
  const level = Object.fromEntries(sections.map((section) => [section.name, section.level]))
  assert.ok(level.drop > level.break + 3 && level.drop > level.intro + 3, JSON.stringify(level))
})

test('score ends each break on its snare roll, whatever the break\'s length', () => {
  const dir = fresh()
  ok('score', dir, '--sections', 'break:4,drop:4,break:3')
  const { file, sections } = audio(dir)
  for (const { start, end } of sections.filter((section) => section.name.startsWith('break'))) {
    const [opening, roll] = peaks(file, [[start + 0.5, start + 1.5], [end - 0.6, end]])
    assert.ok(roll > opening * 1.5, `roll ${roll}, opening ${opening}`)
  }
})

for (const style of ['house', 'funk', 'deep', 'halftime'])
  test(`the ${style} style keeps out the sounds that sting or swoosh`, () => {
    const dir = fresh()
    const roles = Object.keys(JSON.parse(readFileSync(join(dirname(DEMO), `${style}.json`), 'utf8')).roles)
    ok('score', dir, '--style', style, '--sections', roles.map((role) => `${role}:2`).join(','))
    const { tracks, sfx } = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'))
    const banned = tracks.map((track) => track.sound).filter((sound) => ['whoosh', 'reverse', 'tick', 'bell', 'pop'].includes(sound))
    assert.deepEqual(banned, [])
    assert.deepEqual(sfx, [])
  })

test('score --style funk builds from a quiet open to the drop, drops back in the break, and carries its own swing and loudness', () => {
  const dir = fresh()
  ok('score', dir, '--style', 'funk', '--sections', 'open:2,loop:4,drop:4,break:2')
  const { bpm, target, sections } = audio(dir)
  assert.equal(bpm, 100)
  assert.equal(target, -22.3)
  assert.equal(JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8')).swing, 0.06)
  const level = Object.fromEntries(sections.map((section) => [section.name, section.level]))
  assert.ok(level.loop > level.open + 1 && level.drop > level.loop + 1 && level.drop > level.break + 3, JSON.stringify(level))
})

test('score --style deep swells from its drone, holds the kick until the groove\'s last bar, and carries its own tempo and swing', () => {
  const dir = fresh()
  ok('score', dir, '--style', 'deep', '--sections', 'drone:3,rise:4,groove:4,carry:4')
  const { bpm, sections } = audio(dir)
  assert.equal(bpm, 120)
  const score = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'))
  assert.equal(score.swing, 0.08)
  const kick = score.tracks.find((track) => track.sound === 'kick')
  assert.deepEqual(Object.keys(kick.play), ['groove', 'carry'])
  assert.match(kick.patterns[kick.play.groove].steps, /^[. ]{51}X/)
  const level = Object.fromEntries(sections.map((section) => [section.name, section.level]))
  assert.ok(level.rise > level.drone + 2 && level.carry > level.rise + 1, JSON.stringify(level))
})

test('score --style halftime keeps its kick to beats 1 and 3 with a pickup, leaves one kick under the typing, plays the melody in the hook alone, and climbs from a quiet open to the drop', () => {
  const dir = fresh()
  ok('score', dir, '--style', 'halftime', '--sections', 'open:3,rise:6,type:3,build:3,drop:8,hook:8,theme:6,tail:5')
  const { bpm, sections } = audio(dir)
  assert.equal(bpm, 128)
  const score = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'))
  const kick = score.tracks.find((track) => track.name === 'kick')
  const beats = (section) => kick.patterns[kick.play[section]].notes.map(([at]) => at % 4)
  assert.deepEqual([...new Set(['rise', 'drop', 'hook', 'theme'].flatMap(beats))].sort(), [0, 2, 3.5])
  assert.deepEqual(kick.patterns[kick.play.type].notes.map(([at]) => at), [0])
  assert.deepEqual(Object.keys(score.tracks.find((track) => track.name === 'lead').play), ['hook'])
  const level = Object.fromEntries(sections.map((section) => [section.name, section.level]))
  assert.ok(level.rise > level.open + 5 && level.drop > level.rise + 3 && level.drop > level.tail + 4, JSON.stringify(level))
})

test('a cue keeps its variation when another is added after it, and loses it when one is put before it', () => {
  const key = { sound: 'key', at: 1, repeat: 4, every: 0.1 }
  const extra = { sound: 'riser', at: 3 }
  const vary = (sfx) => plan({ bpm: 120, sfx }).sfx.filter((cue) => cue.sound === 'key').map((cue) => cue.vary)
  assert.deepEqual(vary([key, extra]), vary([key]))
  assert.notDeepEqual(vary([extra, key]), vary([key]))
})

test('score refuses a style it does not hold, and a role from the other style', () => {
  const unknown = demo('score', fresh(), '--style', 'polka', '--sections', 'intro:2')
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /--style takes house or funk or deep or halftime, not "polka"/)
  const crossed = demo('score', fresh(), '--style', 'funk', '--sections', 'tail:2')
  assert.equal(crossed.status, 2)
  assert.match(crossed.stderr, /funk roles:/)
})

test('score leaves a score that is already there alone', () => {
  const dir = scored()
  const before = readFileSync(join(dir, 'score.json'), 'utf8')
  const run = demo('score', dir, '--sections', 'intro:2')
  assert.equal(run.status, 1)
  assert.match(run.stderr, /already there/)
  assert.equal(readFileSync(join(dir, 'score.json'), 'utf8'), before)
})

test('score names the roles when a section asks for one the style does not have', () => {
  const dir = fresh()
  for (const sections of ['chorus:2', 'drop', 'drop:0']) {
    const run = demo('score', dir, '--sections', sections)
    assert.equal(run.status, 2, sections)
    assert.match(run.stderr, /^ {2}break /m)
  }
  assert.equal(existsSync(dir), false)
})

test('fit ranks first the tempo whose bar lines the cuts land on', () => {
  const page = PAGE.replace('data-duration="1"', 'data-duration="2"').replace(
    'data-duration="2" data-rate="2"></section>',
    'data-duration="4"></section><section class="cut" data-duration="2"></section>',
  )
  const { starts, fits } = JSON.parse(ok('fit', project(page), '--json'))
  assert.deepEqual(starts, [0, 2, 6])
  assert.deepEqual(fits.slice(0, 2).map(({ bpm, onBar }) => ({ bpm, onBar })), [
    { bpm: 120, onBar: 3 },
    { bpm: 90, onBar: 1 },
  ])
  near(fits[0].rms, 0, 1e-9)
  assert.ok(fits[2].rms > 0.01)
  const given = JSON.parse(ok('fit', project(), '--at', '0,2.5,5,10', '--json'))
  assert.deepEqual(given.starts, [0, 2.5, 5, 10])
  assert.deepEqual({ bpm: given.fits[0].bpm, onBar: given.fits[0].onBar }, { bpm: 96, onBar: 4 })
})

test('a score with an unknown sound or a cue for a missing cut fails the run and names it', () => {
  const gong = demo('audio', scored({ ...SCORE, sfx: [{ sound: 'gong', at: 1 }] }))
  assert.equal(gong.status, 1)
  assert.match(gong.stderr, /sfx 1: unknown sound "gong"; sounds are pad, /)
  const cut = demo('render', scored({ ...SCORE, sfx: [{ sound: 'impact', cut: 9 }] }))
  assert.equal(cut.status, 1)
  assert.match(cut.stderr, /sfx 1: cut 9 is not one of cuts 1-2/)
})

const LAB_SCORE = {
  bpm: 120,
  sections: [{ name: 'a', bars: 1 }, { name: 'b', bars: 1 }],
  tracks: [
    { name: 'low', sound: 'bass', patterns: { one: { notes: [[0, 'D2', 2]] } }, play: { b: 'one' } },
    { name: 'kick', sound: 'kick', patterns: { four: { steps: 'x...x...x...x...' } } },
  ],
  sfx: [{ sound: 'impact', cut: 2 }, { sound: 'click', at: 1 }],
}

async function lab(t, score = LAB_SCORE, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'video-engine-'))
  writeFileSync(join(dir, 'score.json'), JSON.stringify(score))
  const child = spawn('node', [DEMO, 'lab', dir, '--port', '0', ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill())
  const [line] = await once(child.stdout, 'data')
  return { dir, url: String(line).trim() }
}

const post = (url, body, headers = {}) =>
  fetch(`${url}_lab.json`, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin, ...headers }, body })

test('lab serves the score as timed notes, marks the tracks an instrument can replace, and needs no page', async (t) => {
  const { url } = await lab(t)
  const planned = await (await fetch(`${url}_plan.json`)).json()
  assert.deepEqual(planned.tracks.map(({ name, pitched }) => ({ name, pitched })), [
    { name: 'low', pitched: true },
    { name: 'kick', pitched: false },
  ])
  assert.deepEqual(planned.tracks[0].notes.map(({ midi, length }) => ({ midi, length })), [{ midi: 38, length: 1 }])
  near(planned.tracks[0].notes[0].t, 2, 0.01)
  assert.equal(planned.kicks.length, 8)
  assert.deepEqual(planned.sfx.map(({ sound, t }) => ({ sound, t })), [{ sound: 'click', t: 1 }])
  assert.equal(planned.silent, 1)
  const cut = await (await fetch(`${url}_plan.json?cuts=0,1.5`)).json()
  assert.deepEqual(cut.sfx.map(({ sound, t }) => ({ sound, t })), [{ sound: 'impact', t: 1.5 }, { sound: 'click', t: 1 }])
  const { page, video } = await (await fetch(`${url}_info.json`)).json()
  assert.deepEqual({ page, video }, { page: null, video: false })
  assert.match(await (await fetch(url)).text(), /Sound lab/)
})

test('lab keeps what its own page posts in lab.json and hands it back', async (t) => {
  const { dir, url } = await lab(t)
  assert.deepEqual(await (await fetch(`${url}_lab.json`)).json(), {})
  const settings = JSON.stringify({ tracks: { low: { engine: 'organ' } } })
  assert.equal((await post(url, settings)).status, 204)
  assert.equal(readFileSync(join(dir, 'lab.json'), 'utf8'), settings)
  assert.deepEqual(await (await fetch(`${url}_lab.json`)).json(), JSON.parse(settings))
  assert.equal((await post(url, '{not json')).status, 400)
  assert.equal(readFileSync(join(dir, 'lab.json'), 'utf8'), settings)
})

test('lab refuses a post from another site, a form post, and any request under another host name', async (t) => {
  const { dir, url } = await lab(t)
  assert.equal((await post(url, '{}', { origin: 'http://elsewhere.test' })).status, 403)
  assert.equal((await post(url, '{}', { 'content-type': 'text/plain' })).status, 403)
  assert.equal((await fetch(`${url}_apply`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://elsewhere.test' }, body: '{}' })).status, 403)
  const rebound = await new Promise((resolve) => request(`${url}_plan.json`, { headers: { host: 'elsewhere.test' } }, resolve).end())
  assert.equal(rebound.statusCode, 403)
  assert.equal(existsSync(join(dir, 'lab.json')), false)
})

test('every lab instrument sounds at each of its starting points, loudest at the note and never past full scale', async (t) => {
  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  for (const name of ['synth.js', 'instruments.js']) await page.addScriptTag({ path: join(dirname(DEMO), name) })
  const rows = await page.evaluate(async () => {
    const rate = 48000
    const rows = []
    for (const [id, engine] of Object.entries(window.instruments.engines))
      for (const [preset, params] of Object.entries(engine.presets)) {
        const ctx = new OfflineAudioContext(2, rate * 3, rate)
        window.instruments.voices(window.synth.kit(ctx, window.synth.random(1)))[id]({ t: 1, length: 1, midi: 45, level: 0.8 }, (node) => node.connect(ctx.destination), 0.5, params)
        const buffer = await ctx.startRendering()
        const top = (from, to) => Math.max(...[0, 1].map((channel) => buffer.getChannelData(channel).subarray(from * rate, to * rate).reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)))
        rows.push({ name: `${id} ${preset}`, before: top(0, 0.99), note: top(1, 2), whole: top(0, 3) })
      }
    return rows
  })
  assert.ok(rows.length >= 40, `${rows.length} starting points`)
  assert.deepEqual(rows.filter((row) => !(row.before === 0 && row.note > 0.02 && row.whole <= 1)), [])
})

const write = (url) => fetch(`${url}_apply`, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin }, body: '{}' })

test('lab writes a draft into score.json and clears it, and leaves alone a draft made on a track the score has since changed', async (t) => {
  const { dir, url } = await lab(t)
  const file = join(dir, 'score.json')
  const before = readFileSync(file, 'utf8')
  const [low] = (await (await fetch(`${url}_plan.json`)).json()).tracks
  const pick = { engine: 'boom', params: { boom: { punch: 0 }, organ: { drive: 1 } }, octave: 1, repeat: 1, trim: -3, reverb: 0.2, delay: 0, duck: 0.4 }
  await post(url, JSON.stringify({ tracks: { low: { ...pick, base: 'another score' } } }))
  assert.deepEqual(await (await write(url)).json(), [])
  assert.equal(readFileSync(file, 'utf8'), before)

  await post(url, JSON.stringify({ tracks: { low: { ...pick, base: low.base } } }))
  assert.deepEqual(await (await write(url)).json(), ['low'])
  const after = JSON.parse(readFileSync(file, 'utf8'))
  const { patterns, play, ...settings } = after.tracks[0]
  assert.deepEqual(settings, { name: 'low', sound: 'boom', params: { punch: 0 }, octave: 1, repeat: 1, gain: -3, reverb: 0.2, delay: 0, duck: 0.4 })
  assert.deepEqual({ ...after, tracks: [{ ...LAB_SCORE.tracks[0] }, after.tracks[1]] }, LAB_SCORE)
  assert.equal(readFileSync(file, 'utf8'), `${JSON.stringify(after)}\n`)
  assert.equal(existsSync(join(dir, 'lab.json')), false)
  assert.match(ok('lab', dir, '--apply'), /no change/)
})

test('lab refuses to write a draft that would leave a score audio cannot play', async (t) => {
  const { dir, url } = await lab(t)
  const before = readFileSync(join(dir, 'score.json'), 'utf8')
  const [low] = (await (await fetch(`${url}_plan.json`)).json()).tracks
  await post(url, JSON.stringify({ tracks: { low: { engine: 'score', octave: 0.5, base: low.base } } }))
  const refused = await write(url)
  assert.equal(refused.status, 422)
  assert.match(await refused.text(), /low: octave must be a whole number/)
  assert.equal(readFileSync(join(dir, 'score.json'), 'utf8'), before)
})

const held = (track) => {
  const dir = mkdtempSync(join(tmpdir(), 'video-engine-'))
  const score = { bpm: 120, human: 0, sections: [{ name: 'a', bars: 1 }], tracks: [{ reverb: 0, patterns: { one: { notes: [[0, 'C2', 4]] } }, ...track }] }
  writeFileSync(join(dir, 'score.json'), JSON.stringify(score))
  return audio(dir)
}

test('audio plays a track on a lab instrument, with the settings, the octave and the repeat the track gives', () => {
  const sine = { sound: 'boom', params: { punch: 0, click: 0, drive: 0 } }
  const low = held(sine).bands
  const high = held({ ...sine, octave: 2 }).bands
  assert.ok(low.bass > low.mid && high.mid > high.bass, JSON.stringify({ low, high }))

  const stops = (bars) => held({ sound: 'organ', params: { b16: 0, b513: 0, b8: 0, click: 0, drive: 0, ...bars } }).bands
  const [foot, whistle] = [stops({ b8: 8 }), stops({ b1: 8 })]
  assert.ok(foot.bass > foot.mid && whistle.mid > whistle.bass, JSON.stringify({ foot, whistle }))

  const struck = (track) => held({ sound: 'mallet', params: { decay: 0.15 }, ...track }).hits.map((hit) => Number(hit.at.toFixed(1)))
  assert.deepEqual(struck({}), [0])
  assert.deepEqual(struck({ repeat: 1 }), [0, 0.5, 1, 1.5])
})

test('a score with every lab instrument renders to the same bytes twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'video-engine-'))
  const tracks = Object.keys(ENGINES).map((sound, i) => ({ sound, pan: i % 2 ? 0.3 : -0.3, reverb: 0.3, delay: 0.2, duck: 0.5, patterns: { one: { notes: [[0, ['C3', 'G3'], 3]] } } }))
  tracks.push({ sound: 'kick', patterns: { four: { steps: 'x...x...x...x...' } } })
  writeFileSync(join(dir, 'score.json'), JSON.stringify({ bpm: 120, sections: [{ name: 'a', bars: 2 }], tracks }))
  const first = sha(audio(dir).file)
  assert.equal(sha(audio(dir).file), first)
})

test('a track whose octave is not a whole number fails the run and names the track', () => {
  const run = demo('audio', scored({ ...SCORE, tracks: [{ name: 'low', sound: 'bass', octave: 1.5, patterns: { one: { notes: [[0, 'C2', 1]] } } }], sfx: [] }))
  assert.equal(run.status, 1)
  assert.match(run.stderr, /track low: octave must be a whole number/)
})

test('lab --video serves the video in ranges and times a cue from its hard cut', async (t) => {
  const clip = ok('render', project(), '--fps', '10')
  const { url } = await lab(t, LAB_SCORE, '--video', clip)
  const shot = await (await fetch(`${url}_info.json`)).json()
  assert.equal(shot.video, true)
  near(shot.duration, 2, 0.11)
  const { sfx } = await (await fetch(`${url}_plan.json`)).json()
  near(sfx.find((cue) => cue.sound === 'impact').t, 1, 0.11)
  const part = await fetch(`${url}_video`, { headers: { range: 'bytes=4-11' } })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), `bytes 4-11/${readFileSync(clip).length}`)
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), readFileSync(clip).subarray(4, 12))
})

test('a cue on a lab instrument plays with the settings it gives', () => {
  const stop = (bar) => ({ sound: 'organ', at: 0.2, length: 1, pitch: 'C2', reverb: 0, params: { b16: 0, b513: 0, b8: 0, click: 0, drive: 0, [bar]: 8 } })
  const bands = (bar) => audio(scored({ bpm: 120, sfx: [stop(bar)] })).bands
  const [foot, whistle] = [bands('b8'), bands('b1')]
  assert.ok(foot.bass > foot.mid && whistle.mid > whistle.bass, JSON.stringify({ foot, whistle }))
})

test('lab writes recorded notes onto a track beside the notes it has, and a new part as a track at the end', async (t) => {
  const { dir, url } = await lab(t)
  const [low] = (await (await fetch(`${url}_plan.json`)).json()).tracks
  const tracks = {
    low: { engine: 'score', takes: { b: [[1, 50, 0.5, 0.7]] }, base: low.base },
    lead: { engine: 'mallet', params: { mallet: { decay: 0.3 } }, trim: 2, takes: { a: [[2.5, 64, 0.25, 0.6], [0, 60, 1, 0.8]] }, base: 'new' },
  }
  await post(url, JSON.stringify({ parts: [{ name: 'lead', sound: 'piano' }], tracks }))
  assert.deepEqual(await (await write(url)).json(), ['low', 'lead'])
  const after = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'))
  assert.deepEqual(after.tracks[0].patterns, { one: LAB_SCORE.tracks[0].patterns.one, 'b take': { bars: 1, notes: [[0, 'D2', 2, 0.8], [1, 'D3', 0.5, 0.7]] } })
  assert.deepEqual(after.tracks[0].play, { b: 'b take' })
  assert.deepEqual(after.tracks.at(-1), {
    name: 'lead',
    sound: 'mallet',
    params: { decay: 0.3 },
    gain: -10,
    reverb: 0.2,
    delay: 0,
    duck: 0,
    patterns: { 'a take': { bars: 1, notes: [[0, 'C4', 1, 0.8], [2.5, 'E4', 0.25, 0.6]] } },
    play: { a: 'a take' },
  })
  const heard = (await (await fetch(`${url}_plan.json`)).json()).tracks.at(-1)
  assert.deepEqual(heard.notes.map((note) => note.midi), [60, 64])
  near(heard.notes[1].t, 1.25, 0.01)
})

test('lab keeps the part of a draft it could not write, and refuses recorded notes for a section the score lacks', async (t) => {
  const { dir, url } = await lab(t)
  const [low] = (await (await fetch(`${url}_plan.json`)).json()).tracks
  await post(url, JSON.stringify({ tracks: { low: { engine: 'score', trim: -2, base: low.base }, kick: { engine: 'score', trim: 3, base: 'another score' } } }))
  assert.deepEqual(await (await write(url)).json(), ['low'])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'lab.json'), 'utf8')).tracks), ['kick'])

  const before = readFileSync(join(dir, 'score.json'), 'utf8')
  const [again] = (await (await fetch(`${url}_plan.json`)).json()).tracks
  await post(url, JSON.stringify({ tracks: { low: { engine: 'score', takes: { nowhere: [[0, 60, 1, 0.8]] }, base: again.base } } }))
  const refused = await write(url)
  assert.equal(refused.status, 422)
  assert.match(await refused.text(), /low has notes for a section the score lacks, nowhere/)
  assert.equal(readFileSync(join(dir, 'score.json'), 'utf8'), before)
})
