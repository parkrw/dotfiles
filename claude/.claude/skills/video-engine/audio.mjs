import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const RATE = 48000
const SYNTH = join(dirname(fileURLToPath(import.meta.url)), 'synth.js')
const INSTRUMENTS = join(dirname(fileURLToPath(import.meta.url)), 'instruments.js')
const REVERB_TAIL = 2.5
// Chromium's DynamicsCompressorNode delays its output by this look-ahead.
const LOOKAHEAD = 0.006
const PEAK_CEILING = 10 ** (-1 / 20)
const HOP = RATE * 0.005
const HIT_RISE = 6
const HIT_FLOOR = -45
const HIT_REACH = 0.15
const SILENT = -60
const BANDS = [
  ['sub', 60],
  ['bass', 250],
  ['mid', 2000],
  ['presence', 6000],
  ['air', RATE / 2],
]

export class ScoreError extends Error {}

// loose: seconds a note may land early or late, so a part is not machine-tight. The kick and the
// low end stay on the grid.
export const SOUNDS = {
  pad: { pitch: 'C4', reverb: 0.35, duck: 0.5, loose: 0.006 },
  keys: { pitch: 'C4', reverb: 0.25, duck: 0.25, loose: 0.006 },
  pluck: { pitch: 'C4', reverb: 0.2, delay: 0.25, duck: 0.2, loose: 0.004 },
  bell: { pitch: 'C6', reverb: 0.4, loose: 0.004 },
  bass: { pitch: 'C2', duck: 0.4 },
  sub: { pitch: 'C1', duck: 0.3 },
  kick: {},
  snare: { reverb: 0.12, loose: 0.002 },
  clap: { reverb: 0.18, loose: 0.003 },
  hat: { loose: 0.004 },
  openhat: { loose: 0.004 },
  rim: { reverb: 0.1, loose: 0.003 },
  shaker: { loose: 0.005 },
  whoosh: { length: 0.6, reverb: 0.2 },
  riser: { pitch: 'C3', length: 2, reverb: 0.25 },
  reverse: { length: 1.5, reverb: 0.3 },
  impact: { length: 1.5, reverb: 0.45 },
  drop: { pitch: 'C1', length: 1.2, reverb: 0.1 },
  click: { reverb: 0.05 },
  tick: { reverb: 0.05 },
  pop: { pitch: 'C4', reverb: 0.1 },
  key: { reverb: 0.04 },
}

// The lab's instruments are sounds too, each with the settings its track gives in "params".
const shelf = {}
new Function('window', readFileSync(INSTRUMENTS, 'utf8'))(shelf)
export const ENGINES = shelf.instruments.engines
for (const name of Object.keys(ENGINES)) SOUNDS[name] = { pitch: 'C3', loose: name === 'boom' ? 0 : 0.004, instrument: true }
export const PITCHED = ['pad', 'keys', 'pluck', 'bell', 'bass', 'sub', ...Object.keys(ENGINES)]

const STEP = { x: 0.8, X: 1, o: 0.45 }
const SEMITONE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function midi(pitch, where) {
  if (Number.isFinite(pitch)) return pitch
  const name = /^([a-g])([#b]?)(-?\d)$/i.exec(String(pitch))
  if (!name) throw new ScoreError(`${where}: pitch ${JSON.stringify(pitch)} is not a note name like C4 or a MIDI number`)
  return SEMITONE[name[1].toLowerCase()] + (name[2] === '#' ? 1 : name[2] === 'b' ? -1 : 0) + (Number(name[3]) + 1) * 12
}

function sound(name, where) {
  if (!Object.hasOwn(SOUNDS, name))
    throw new ScoreError(`${where}: unknown sound ${JSON.stringify(name)}; sounds are ${Object.keys(SOUNDS).join(', ')}`)
  return SOUNDS[name]
}

const gain = (db) => 10 ** ((db ?? 0) / 20)

export function patternNotes(pattern, beats, fallback, where) {
  const out = []
  for (const [at, pitch = pattern.pitch ?? fallback, length = 1, level = 0.8] of pattern.notes ?? [])
    for (const one of [].concat(pitch)) out.push({ at, midi: midi(one, where), length, level })
  const steps = [...(pattern.steps ?? '').replace(/\s/g, '')]
  steps.forEach((mark, i) => {
    if (mark === '.' || mark === '-') return
    if (!STEP[mark]) throw new ScoreError(`${where}: step ${JSON.stringify(mark)} is not one of x X o . -`)
    for (const one of [].concat(pattern.pitch ?? fallback))
      out.push({ at: (i * beats) / steps.length, midi: midi(one, where), length: pattern.length ?? beats / steps.length, level: STEP[mark] })
  })
  return out
}

// Turns a score into absolute-time notes and cues. cuts, when the video has any, give "cut" cues
// their times.
export function plan(score, { cuts, duration = 0 } = {}) {
  const bpm = Number(score.bpm)
  if (!(bpm > 0)) throw new ScoreError('score: bpm must be a positive number')
  const meter = score.meter ?? 4
  const beat = 60 / bpm
  const lead = score.offset ?? 0
  const seed = score.seed ?? 1
  const human = score.human ?? 1
  const swing = score.swing ?? 0

  let bars = 0
  const sections = (score.sections ?? []).map((section, i) => {
    if (!section.name || !(section.bars > 0)) throw new ScoreError(`section ${i + 1}: needs a name and a positive number of bars`)
    const start = lead + bars * meter * beat
    bars += section.bars
    return { name: section.name, bar: bars - section.bars + 1, bars: section.bars, start, end: lead + bars * meter * beat }
  })
  const named = (name, where) => {
    const section = sections.find((one) => one.name === name)
    if (!section) throw new ScoreError(`${where}: no section named ${JSON.stringify(name)}`)
    return section
  }

  const tracks = (score.tracks ?? []).map((track, i) => {
    const where = `track ${track.name ?? i + 1}`
    const defaults = sound(track.sound, where)
    if (!sections.length) throw new ScoreError(`${where}: a score with tracks needs sections`)
    if (!Number.isInteger(track.octave ?? 0)) throw new ScoreError(`${where}: octave must be a whole number`)
    if (!((track.repeat ?? 0) >= 0)) throw new ScoreError(`${where}: repeat is a number of beats, 0 or more`)
    const patterns = track.patterns ?? {}
    const play = track.play ?? Object.keys(patterns)[0]
    const everywhere = typeof play === 'string' || Array.isArray(play)
    if (!everywhere) for (const name of Object.keys(play ?? {})) named(name, `${where} play`)
    const rand = random(seed * 1000 + i)
    const notes = []
    for (const section of sections) {
      const names = [].concat((everywhere ? play : play?.[section.name]) ?? [])
      const total = section.bars * meter
      for (let at = 0, turn = 0; names.length && at < total; turn++) {
        const name = names[turn % names.length]
        const pattern = patterns[name]
        if (!pattern) throw new ScoreError(`${where}: no pattern named ${JSON.stringify(name)}`)
        const beats = (pattern.bars ?? 1) * meter
        for (const note of patternNotes(pattern, beats, defaults.pitch ?? 'C4', `${where} pattern ${name}`)) {
          if (at + note.at >= total) continue
          const offbeat = Math.abs(((note.at * 4) % 2) - 1) < 1e-6
          const drift = (rand() - 0.5) * 2 * (defaults.loose ?? 0) * human
          notes.push({
            t: Math.max(0, section.start + (at + note.at + (offbeat ? swing / 4 : 0)) * beat + drift),
            length: note.length * beat,
            midi: note.midi,
            level: note.level * (1 + (rand() - 0.5) * 0.2 * human),
          })
        }
        at += beats
      }
    }
    return {
      name: track.name ?? track.sound,
      sound: track.sound,
      level: gain(track.gain),
      side: track.pan ?? 0,
      reverb: track.reverb ?? defaults.reverb ?? 0,
      delay: track.delay ?? defaults.delay ?? 0,
      duck: track.duck ?? defaults.duck ?? 0,
      tone: track.tone ?? 0.5,
      params: track.params,
      octave: track.octave ?? 0,
      repeat: track.repeat ?? 0,
      notes,
    }
  })

  const sfx = (score.sfx ?? []).flatMap((cue, i) => {
    const where = `sfx ${i + 1}`
    const defaults = sound(cue.sound, where)
    let t
    if (cue.cut !== undefined) {
      const cut = cuts?.find((one) => one.n === cue.cut)
      if (!cut)
        throw new ScoreError(
          cuts ? `${where}: cut ${cue.cut} is not one of cuts 1-${cuts.length}` : `${where}: cut ${cue.cut} needs a page, or --video, to take its time from`,
        )
      t = cut.start
    } else if (cue.section !== undefined) t = named(cue.section, where).start
    else if (cue.bar !== undefined) t = lead + ((cue.bar - 1) * meter + (cue.beat ?? 1) - 1) * beat
    else if (cue.at !== undefined) t = cue.at
    else throw new ScoreError(`${where}: needs one of cut, section, bar or at`)
    const rand = random(seed * 7919 + i)
    const count = cue.repeat ?? 1
    return Array.from({ length: count }, (_, turn) => ({
      sound: cue.sound,
      t: Math.max(0, t + (cue.offset ?? 0) + turn * (cue.every ?? 0.08)),
      length: cue.length ?? defaults.length ?? 0.2,
      midi: midi(cue.pitch ?? defaults.pitch ?? 'C4', where),
      level: gain(cue.gain) * (1 + (rand() - 0.5) * (count > 1 ? 0.5 : 0)),
      vary: rand(),
      side: cue.pan ?? 0,
      reverb: cue.reverb ?? defaults.reverb ?? 0,
      params: cue.params,
    }))
  })

  const music = sections.at(-1)?.end ?? 0
  const last = Math.max(0, ...sfx.map((cue) => cue.t + cue.length))
  return {
    rate: RATE,
    seconds: Math.max(music + REVERB_TAIL, last + REVERB_TAIL, duration),
    content: Math.max(music, duration, ...sfx.map((cue) => cue.t)),
    lufs: score.lufs ?? -16,
    bpm,
    beat,
    meter,
    lead,
    seed,
    sections,
    tracks,
    sfx,
    kicks: tracks.filter((track) => track.sound === 'kick').flatMap((track) => track.notes.map((note) => note.t)),
  }
}

export async function synthesise(browser, planned) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.addScriptTag({ path: SYNTH })
  await page.addScriptTag({ path: INSTRUMENTS })
  await page.evaluate((score) => window.synth.render(score), planned)
  const shift = Math.round(LOOKAHEAD * RATE)
  const channels = []
  for (const i of [0, 1]) {
    const bytes = Buffer.from(await page.evaluate((n) => window.synth.channel(n), i), 'base64')
    const delayed = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
    const channel = new Float32Array(delayed.length)
    channel.set(delayed.subarray(shift))
    channels.push(channel)
  }
  await context.close()
  return channels
}

function biquad(input, [b0, b1, b2, a1, a2]) {
  const out = new Float64Array(input.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < input.length; i++) {
    const y = b0 * input[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = input[i]
    y2 = y1
    y1 = y
    out[i] = y
  }
  return out
}

// ITU-R BS.1770-4 K-weighting at 48 kHz: the high shelf, then the high-pass.
const K_SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]
const K_HIGHPASS = [1, -2, 1, -1.99004745483398, 0.99007225036621]

// Integrated loudness in LUFS, gated as BS.1770-4 specifies.
export function loudness(channels) {
  const weighted = channels.map((channel) => biquad(biquad(channel, K_SHELF), K_HIGHPASS))
  const block = RATE * 0.4
  const powers = []
  for (let from = 0; from + block <= channels[0].length; from += RATE * 0.1) {
    let power = 0
    for (const channel of weighted) {
      let sum = 0
      for (let i = from; i < from + block; i++) sum += channel[i] * channel[i]
      power += sum / block
    }
    powers.push(power)
  }
  const lufs = (power) => -0.691 + 10 * Math.log10(power)
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length
  const heard = powers.filter((power) => lufs(power) > -70)
  if (!heard.length) return -Infinity
  const gate = lufs(mean(heard)) - 10
  return lufs(mean(heard.filter((power) => lufs(power) > gate)))
}

function peak(channels) {
  let top = 0
  for (const channel of channels) for (let i = 0; i < channel.length; i++) top = Math.max(top, Math.abs(channel[i]))
  return top
}

// Scales the mix to the target loudness, or as near as the peak ceiling allows.
export function master(channels, target) {
  const measured = loudness(channels)
  if (measured === -Infinity) return
  const scale = Math.min(10 ** ((target - measured) / 20), PEAK_CEILING / peak(channels))
  for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scale
}

export function writeWav(file, channels) {
  const frames = channels[0].length
  const data = Buffer.alloc(frames * 6)
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < 2; c++)
      data.writeIntLE(Math.round(Math.max(-1, Math.min(1, channels[c][i])) * 8388607), (i * 2 + c) * 3, 3)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(2, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 6, 28)
  header.writeUInt16LE(6, 32)
  header.writeUInt16LE(24, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  writeFileSync(file, Buffer.concat([header, data]))
}

export function decode(file) {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vn', '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'], {
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const mixed = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
  const channels = [new Float32Array(mixed.length / 2), new Float32Array(mixed.length / 2)]
  for (let i = 0; i < mixed.length; i++) channels[i % 2][i >> 1] = mixed[i]
  return channels
}

function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (-2 * Math.PI) / size
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < size / 2; k++) {
        const wr = Math.cos(angle * k)
        const wi = Math.sin(angle * k)
        const a = i + k
        const b = a + size / 2
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
    }
  }
}

// Each band's share of the energy in dB below the whole.
function bands(mono) {
  const size = 4096
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  const power = new Float64Array(size / 2)
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let from = 0; from + size <= mono.length; from += size / 2) {
    for (let i = 0; i < size; i++) {
      re[i] = mono[from + i] * window[i]
      im[i] = 0
    }
    fft(re, im)
    for (let k = 0; k < size / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k]
  }
  const total = power.reduce((a, b) => a + b, 0)
  let floor = 0
  return Object.fromEntries(
    BANDS.map(([name, top]) => {
      let sum = 0
      for (let k = 0; k < size / 2; k++) if ((k * RATE) / size >= floor && (k * RATE) / size < top) sum += power[k]
      floor = top
      return [name, total ? 10 * Math.log10(sum / total + 1e-12) : -Infinity]
    }),
  )
}

// Level in dB over each 10 ms window, one every 5 ms.
function envelope(mono) {
  const level = []
  for (let from = 0; from + 2 * HOP <= mono.length; from += HOP) {
    let sum = 0
    for (let i = from; i < from + 2 * HOP; i++) sum += mono[i] * mono[i]
    level.push(10 * Math.log10(sum / (2 * HOP) + 1e-10))
  }
  return level
}

// What the audio alone shows, plus, given cuts or a plan, how each lines up with it.
export function measure(channels, { cuts, planned } = {}) {
  const mono = Float32Array.from(channels[0], (left, i) => (left + channels[1][i]) / 2)
  const level = envelope(mono)
  const seconds = (i) => (i * HOP) / RATE
  // A rise is over the loudest of the 40 ms before, not the one window before: a 10 ms window on
  // a 40 Hz kick tail swings with the wave's phase, and each swing would read as a hit. Before
  // the first sample there is silence, so a sound that starts at 0 is a hit too.
  const rise = level.map((value, i) => value - Math.max(-100, ...level.slice(Math.max(0, i - 9), Math.max(0, i - 1))))
  const hits = []
  for (let i = 0; i < level.length; i++) {
    if (rise[i] < HIT_RISE || level[i] < HIT_FLOOR) continue
    if (rise.slice(Math.max(0, i - 6), i + 7).some((other) => other > rise[i])) continue
    hits.push({ at: seconds(i), rise: rise[i] })
  }
  const silences = []
  // Past the last section, cue and cut only the reverb's tail is left, which is meant to die away.
  const windows = planned ? Math.min(level.length, Math.round((planned.content * RATE) / HOP)) : level.length
  for (let i = 0; i < windows; i++) {
    if (level[i] >= SILENT) continue
    let end = i
    while (end < windows && level[end] < SILENT) end++
    if (seconds(end - i) >= 1) silences.push({ start: seconds(i), end: seconds(end) })
    i = end
  }
  const power = (from, to) => {
    let sum = 0
    const first = Math.round(from * RATE)
    const last = Math.min(mono.length, Math.round(to * RATE))
    for (let i = first; i < last; i++) sum += mono[i] * mono[i]
    return 10 * Math.log10(sum / Math.max(1, last - first) + 1e-10)
  }
  const top = peak(channels)
  const result = {
    seconds: mono.length / RATE,
    lufs: loudness(channels),
    peak: top ? 20 * Math.log10(top) : -Infinity,
    bands: bands(mono),
    hits,
    silences,
  }
  if (planned) {
    Object.assign(result, { bpm: planned.bpm, meter: planned.meter, target: planned.lufs })
    result.sections = planned.sections.map((section) => ({ ...section, level: power(section.start, section.end) }))
  }
  if (cuts)
    result.cuts = cuts.map(({ n, start }) => {
      const near = hits.reduce((best, hit) => (Math.abs(hit.at - start) < Math.abs((best?.at ?? Infinity) - start) ? hit : best), null)
      const row = { n, start, hit: near && Math.abs(near.at - start) <= HIT_REACH ? near.at - start : null }
      return planned ? { ...row, ...grid(start - planned.lead, planned.beat, planned.meter) } : row
    })
  return result
}

function grid(t, beat, meter) {
  const nearest = Math.round(t / beat)
  return {
    bar: Math.floor(nearest / meter) + 1,
    beat: (((nearest % meter) + meter) % meter) + 1,
    off: t - nearest * beat,
  }
}

// Tempos whose beats the cut entrances fall closest to, best first. The error is ranked as a
// share of the beat, or a fast tempo would win only for having more beats to land on.
export function tempos(starts, from, to, meter = 4) {
  const tried = []
  for (let tenths = Math.round(from * 10); tenths <= Math.round(to * 10); tenths++) {
    const bpm = tenths / 10
    const beat = 60 / bpm
    const cuts = starts.map((start) => grid(start, beat, meter))
    const rms = Math.sqrt(cuts.reduce((sum, cut) => sum + cut.off * cut.off, 0) / cuts.length)
    tried.push({
      bpm,
      beat,
      rms,
      worst: Math.max(...cuts.map((cut) => Math.abs(cut.off))),
      onBar: cuts.filter((cut) => cut.beat === 1).length,
      cuts,
    })
  }
  const cost = (i) => (tried[i] ? Math.round((tried[i].rms / tried[i].beat) * 1e4) : Infinity)
  return tried
    .map((fit, i) => ({ fit, cost: cost(i), low: cost(i) <= cost(i - 1) && cost(i) <= cost(i + 1) }))
    .filter(({ low }) => low)
    .sort((a, b) => a.cost - b.cost || b.fit.onBar - a.fit.onBar)
    .map(({ fit }) => fit)
}

const ms = (seconds) => `${seconds >= 0 ? '+' : '-'}${Math.abs(Math.round(seconds * 1000))} ms`

export function describe(result) {
  const s = (n) => n.toFixed(2)
  const lines = [
    `${s(result.seconds)} s  ${result.bpm ? `${result.bpm} bpm  ` : ''}${result.lufs.toFixed(1)} LUFS  peak ${result.peak.toFixed(1)} dB  ${result.hits.length} hits`,
    `share of energy, dB below the whole: ${Object.entries(result.bands)
      .map(([name, db]) => `${name} ${db.toFixed(1)}`)
      .join('  ')}`,
  ]
  if (result.lufs < result.target - 0.5)
    lines.push(`the peak ceiling holds this ${(result.target - result.lufs).toFixed(1)} dB under the ${result.target} LUFS target: the loudest hit stands too far above the rest`)
  if (result.sections?.length)
    lines.push(
      '',
      'section          bars   start     end   level',
      ...result.sections.map(
        (section) =>
          `${section.name.padEnd(14)} ${`${section.bar}-${section.bar + section.bars - 1}`.padStart(6)}  ${s(section.start).padStart(6)}  ${s(section.end).padStart(6)}  ${section.level.toFixed(1).padStart(6)}`,
      ),
    )
  if (result.cuts)
    lines.push(
      '',
      ` cut  enters${result.bpm ? '  bar.beat  off the beat' : ''}  nearest hit`,
      ...result.cuts.map(
        (cut) =>
          `${String(cut.n).padStart(4)}  ${s(cut.start).padStart(6)}${result.bpm ? `  ${`${cut.bar}.${cut.beat}`.padStart(8)}  ${ms(cut.off).padStart(12)}` : ''}  ${(cut.hit === null ? '-' : ms(cut.hit)).padStart(11)}`,
      ),
    )
  lines.push(
    '',
    result.silences.length ? 'silent for a second or more' : 'silent for a second or more: none',
    ...result.silences.map((gap) => `  ${s(gap.start)}-${s(gap.end)}`),
  )
  return lines.join('\n')
}

export function describeFit(fits, starts, unit, meter = 4) {
  const s = (n) => n.toFixed(2)
  const best = fits[0]
  return [
    '  bpm  off the beat (rms)   worst  on a bar line',
    ...fits
      .slice(0, 5)
      .map(
        (fit) =>
          `${fit.bpm.toFixed(1).padStart(5)}  ${`${Math.round(fit.rms * 1000)} ms`.padStart(18)}  ${`${Math.round(fit.worst * 1000)} ms`.padStart(6)}  ${`${fit.onBar} of ${starts.length}`.padStart(13)}`,
      ),
    '',
    `at ${best.bpm} bpm a beat is ${best.beat.toFixed(4)} s and a bar ${(best.beat * meter).toFixed(4)} s; "move" lands the ${unit} on its beat`,
    `${unit.padStart(4)}  enters  bar.beat     move`,
    ...best.cuts.map(
      (cut, i) => `${String(i + 1).padStart(4)}  ${s(starts[i]).padStart(6)}  ${`${cut.bar}.${cut.beat}`.padStart(8)}  ${ms(-cut.off).padStart(7)}`,
    ),
  ].join('\n')
}
