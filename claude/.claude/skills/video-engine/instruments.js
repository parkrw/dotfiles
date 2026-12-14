;(() => {
  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)
  const clamp = (x, low, high) => Math.min(high, Math.max(low, x))
  const mix = (a, b, x) => a + (b - a) * x

  const num = (id, label, min, max, value, unit = '', step) => ({ id, label, min, max, value, unit, step: step ?? (max - min) / 200 })
  const time = (id, label, min, max, value, unit = 's') => ({ id, label, min, max, value, unit, log: true })
  const pick = (id, label, options, value = options[0]) => ({ id, label, options, value })
  const flag = (id, label, value = false) => ({ id, label, toggle: true, value })
  const group = (name, ...params) => params.map((param) => ({ ...param, group: name }))

  const stores = new WeakMap()
  function cached(ctx, key, make) {
    let store = stores.get(ctx)
    if (!store) stores.set(ctx, (store = new Map()))
    if (!store.has(key)) {
      if (store.size > 400) store.clear()
      store.set(key, make())
    }
    return store.get(key)
  }

  function tools(k) {
    const { ctx, gain, filter, osc } = k
    const wave = (key, amps) =>
      cached(ctx, 'wave ' + key, () => {
        const power = Math.hypot(...amps) || 1
        const imag = Float32Array.from([0, ...amps.map((amp) => amp / power)])
        return ctx.createPeriodicWave(new Float32Array(imag.length), imag, { disableNormalization: true })
      })
    const tone = (shape, frequency, from, to, cents = 0) => {
      const node = osc('sine', frequency, from, to, cents)
      node.setPeriodicWave(shape)
      return node
    }
    const shaper = (key, fn) => {
      const node = ctx.createWaveShaper()
      node.curve = cached(ctx, 'curve ' + key, () => Float32Array.from({ length: 4097 }, (_, i) => fn(i / 2048 - 1)))
      return node
    }
    const steady = (value, from, to) => {
      const node = ctx.createConstantSource()
      node.offset.value = value
      node.start(from)
      node.stop(to)
      return node
    }
    const adsr = (peak, t, end, attack, decay, sustain, release) => {
      const node = gain(0)
      node.gain.setValueAtTime(0, t)
      node.gain.linearRampToValueAtTime(peak, t + attack)
      node.gain.setTargetAtTime(peak * sustain, t + attack, Math.max(0.005, decay / 4))
      node.gain.setTargetAtTime(0, end, Math.max(0.003, release / 5))
      return node
    }
    const sample = (buffer, from, to, rate = 1) => {
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.playbackRate.value = rate
      node.start(from)
      node.stop(to)
      return node
    }
    const peaking = (frequency, q, db) => {
      const node = filter('peaking', frequency, q)
      node.gain.value = db
      return node
    }
    return { ...k, wave, tone, shaper, steady, adsr, sample, peaking }
  }

  const span = (n, attack, release) => {
    const end = Math.max(n.t + n.length, n.t + attack + 0.005)
    return [end, end + release * 1.4 + 0.02]
  }

  const DRAWBARS = [['b16', 1], ['b513', 3], ['b8', 2], ['b4', 4], ['b223', 6], ['b2', 8], ['b135', 10], ['b113', 12], ['b1', 16]]
  const registration = (digits) => Object.fromEntries(DRAWBARS.map(([id], i) => [id, Number(digits[i])]))

  const BARS = {
    marimba: { ratios: [1, 3.93, 9.6], amps: [1, 0.3, 0.1], ring: [1, 0.22, 0.08] },
    vibraphone: { ratios: [1, 4, 10.1], amps: [1, 0.22, 0.07], ring: [1, 0.55, 0.25] },
    kalimba: { ratios: [1, 6.27, 17.55], amps: [1, 0.25, 0.06], ring: [1, 0.12, 0.04] },
    woodblock: { ratios: [1, 2.76, 5.4], amps: [1, 0.5, 0.25], ring: [1, 0.5, 0.3] },
  }

  const VOWELS = [[800, 1150, 2900], [400, 1600, 2700], [270, 2300, 3000], [450, 800, 2830], [325, 700, 2700]]

  // A plucked string by Karplus-Strong: a burst of noise goes round a delay one period long,
  // losing its top through a low-pass on every lap.
  function string(ctx, midi, p) {
    const rate = ctx.sampleRate
    const f = hz(midi)
    const length = Math.ceil(clamp(p.decay * 1.3 + 0.3, 0.3, 8) * rate)
    const data = new Float32Array(length)
    const c = 1 - Math.exp((-2 * Math.PI * Math.min(rate * 0.45, f * 2 ** (1 + 5.5 * p.bright))) / rate)
    const w = (2 * Math.PI * f) / rate
    const re = 1 - (1 - c) * Math.cos(w)
    const im = (1 - c) * Math.sin(w)
    const loss = Math.min(0.99995, (10 ** (-3 / (p.decay * f)) * Math.hypot(re, im)) / c)
    const total = rate / f - Math.atan2(im, re) / w
    const whole = Math.max(2, Math.floor(total - 0.3))
    const frac = total - whole
    const pass = (1 - frac) / (1 + frac)

    const rand = window.synth.random(midi * 7919 + 1)
    const burst = new Float32Array(whole)
    const edge = 1 - Math.exp((-2 * Math.PI * Math.min(rate * 0.45, f * 2 ** (1 + 5.5 * p.bright) * (0.4 + 3 * p.hard))) / rate)
    let one = 0
    let two = 0
    let mean = 0
    for (let i = 0; i < whole; i++) {
      one += edge * (rand() * 2 - 1 - one)
      two += edge * (one - two)
      burst[i] = two
      mean += two / whole
    }
    for (let i = 0; i < whole; i++) burst[i] -= mean
    const comb = Math.max(1, Math.round(p.pick * whole))
    const pulse = Float32Array.from({ length: whole + comb }, (_, i) => (burst[i] ?? 0) - (i >= comb ? burst[i - comb] : 0))

    const line = new Float32Array(whole)
    let at = 0
    let low = 0
    let before = 0
    let after = 0
    let power = 0
    const settled = [Math.round(rate * 0.02), Math.min(length, Math.round(rate * 0.25))]
    for (let i = 0; i < length; i++) {
      low += c * (line[at] - low)
      after = pass * low + before - pass * after
      before = low
      const y = (pulse[i] ?? 0) + loss * after
      line[at] = y
      at = (at + 1) % whole
      data[i] = y
      if (i >= settled[0] && i < settled[1]) power += y * y
    }
    // Levelled by the ringing string: the pluck is a burst far above it, held here to 12 dB over.
    const body = Math.sqrt(power / (settled[1] - settled[0])) || 1
    const fade = Math.round(rate * 0.03)
    for (let i = 0; i < length; i++) data[i] = 0.8 * Math.tanh(data[i] / (4 * body)) * Math.min(1, (length - i) / fade)
    const buffer = ctx.createBuffer(1, length, rate)
    buffer.copyToChannel(data, 0)
    return buffer
  }

  const engines = {
    organ: {
      label: 'Tonewheel organ',
      about: 'Nine drawbars of pure sine, a key click, percussion and a rotary speaker.',
      level: 0.22,
      params: [
        ...group('Drawbars', ...[["16'", 8], ["5⅓'", 8], ["8'", 8], ["4'", 0], ["2⅔'", 0], ["2'", 0], ["1⅗'", 0], ["1⅓'", 0], ["1'", 0]].map(([label, value], i) => num(DRAWBARS[i][0], label, 0, 8, value, '', 1))),
        ...group('Attack', num('click', 'Key click', 0, 1, 0.25), pick('perc', 'Percussion', ['off', '2nd', '3rd']), num('percLevel', 'Percussion level', 0, 1, 0.5), time('attack', 'Swell in', 0.003, 1.5, 0.006), time('release', 'Release', 0.02, 2, 0.06)),
        ...group('Speaker', num('rotary', 'Rotary depth', 0, 1, 0.35), time('rotaryRate', 'Rotary speed', 0.3, 9, 0.8, 'Hz'), num('drive', 'Drive', 0, 1, 0.15)),
      ],
      presets: {
        'Jazz 888': {},
        'Full': { ...registration('888888888'), rotaryRate: 6.6, drive: 0.4 },
        'Bass pedals': { ...registration('808000000'), click: 0.1, rotary: 0, drive: 0.3 },
        'Gospel': { ...registration('888000008'), perc: '3rd', rotaryRate: 6.6, drive: 0.35 },
        'Flutes': { ...registration('008030010'), click: 0, rotary: 0.2, drive: 0 },
        'Slow swell': { ...registration('868400000'), click: 0, attack: 0.5, release: 0.8, rotary: 0.5 },
      },
      voice: (k, L) => (n, out, p) => {
        const amps = new Array(16).fill(0)
        for (const [id, harmonic] of DRAWBARS) if (p[id] > 0) amps[harmonic - 1] = 10 ** (((p[id] - 8) * 3) / 20)
        if (!amps.some(Boolean)) return
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const body = k.tone(k.wave('organ ' + amps, amps), f / 2, n.t, stop)
        const hot = 1 + p.drive * 9
        const parts = [
          p.drive > 0.01
            ? body.connect(k.gain(0.4)).connect(k.shaper('tanh ' + hot, (x) => Math.tanh(x * hot) / Math.tanh(hot))).connect(k.gain(1.2 / (1 + p.drive)))
            : body,
        ]
        if (p.click > 0) parts.push(k.noise(n.t, n.t + 0.03).connect(k.filter('bandpass', 2600, 0.8)).connect(k.strike(p.click * 0.8, n.t, 0.012, 0.0005)))
        if (p.perc !== 'off') parts.push(k.osc('sine', f * (p.perc === '2nd' ? 2 : 3), n.t, n.t + 0.6).connect(k.strike(p.percLevel * 1.2, n.t, 0.3)))
        const amp = k.adsr(L * n.level, n.t, end, p.attack, 1, 1, p.release)
        k.join(parts, amp)
        if (!(p.rotary > 0)) return out(amp)
        const spin = k.osc('sine', p.rotaryRate, n.t, stop)
        const horn = k.gain(1)
        const side = k.pan(0)
        spin.connect(k.gain(p.rotary * 12)).connect(body.detune)
        spin.connect(k.gain(p.rotary * 0.25)).connect(horn.gain)
        spin.connect(k.gain(p.rotary * 0.6)).connect(side.pan)
        out(amp.connect(horn).connect(side))
      },
    },

    fm: {
      label: 'FM, two operators',
      about: 'One sine bending another: electric piano tines, rubbery basses, glassy organs.',
      level: 0.3,
      params: [
        ...group('Tone', num('ratio', 'Modulator ratio', 0.5, 12, 1, '', 0.5), num('index', 'Depth', 0, 12, 1.8), time('indexDecay', 'Depth decay', 0.02, 4, 0.35), num('indexSustain', 'Depth held', 0, 1, 0.12), num('detune', 'Beating', 0, 30, 3, 'ct')),
        ...group('Tine', num('tine', 'Tine level', 0, 1, 0.4), num('tineRatio', 'Tine ratio', 3, 20, 14, '', 1)),
        ...group('Shape', time('attack', 'Attack', 0.002, 1, 0.004), time('decay', 'Decay', 0.05, 6, 1.6), num('sustain', 'Sustain', 0, 1, 0.25), time('release', 'Release', 0.02, 3, 0.25)),
        ...group('Motion', num('spread', 'Stereo spread', 0, 20, 5, 'ct'), num('trem', 'Tremolo', 0, 1, 0.2), time('tremRate', 'Tremolo speed', 0.5, 12, 4.5, 'Hz')),
      ],
      presets: {
        'Tine piano': {},
        'Rubber bass': { index: 4.5, indexDecay: 0.14, indexSustain: 0.1, tine: 0, decay: 0.6, sustain: 0.6, release: 0.08, spread: 0, trem: 0, detune: 0 },
        'Wood bass': { ratio: 2, index: 1.4, indexDecay: 0.09, indexSustain: 0.05, tine: 0, decay: 0.9, sustain: 0.2, release: 0.12, spread: 0, trem: 0 },
        'Glass organ': { ratio: 2, index: 0.9, indexDecay: 1, indexSustain: 0.8, tine: 0.1, attack: 0.03, decay: 2, sustain: 0.9, release: 0.5, trem: 0.1, spread: 9 },
        'Clav': { ratio: 3, index: 4, indexDecay: 0.25, indexSustain: 0.25, tine: 0, decay: 0.5, sustain: 0.3, release: 0.05, spread: 0, trem: 0 },
        'Hollow reed': { ratio: 0.5, index: 2.2, indexDecay: 0.5, indexSustain: 0.7, tine: 0, attack: 0.04, decay: 2, sustain: 0.85, release: 0.3, trem: 0.15, tremRate: 5.5 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const sides = p.spread > 0 ? [[-p.spread, -0.6, 0.7], [p.spread, 0.6, 0.7]] : [[0, 0, 1]]
        const parts = []
        for (const [cents, side, share] of sides) {
          const pairs = [[p.ratio, p.index, p.indexDecay, p.indexSustain, share]]
          if (p.tine > 0) pairs.push([p.tineRatio, 0.5, 0.05, 0, share * p.tine])
          for (const [ratio, depth, decay, rest, level] of pairs) {
            const carrier = k.osc('sine', f, n.t, stop, cents)
            const index = k.gain(0)
            const swing = f * ratio * depth * (0.4 + 0.75 * n.level)
            index.gain.setValueAtTime(swing, n.t)
            index.gain.setTargetAtTime(swing * rest, n.t, decay / 3)
            k.osc('sine', f * ratio, n.t, stop, cents + p.detune).connect(index).connect(carrier.frequency)
            const placed = carrier.connect(k.gain(level))
            parts.push(side ? placed.connect(k.pan(side)) : placed)
          }
        }
        const amp = k.adsr(L * n.level, n.t, end, p.attack, p.decay, p.sustain, p.release)
        k.join(parts, amp)
        if (!(p.trem > 0)) return out(amp)
        const wobble = k.gain(1 - p.trem * 0.3)
        k.osc('sine', p.tremRate, n.t, stop).connect(k.gain(p.trem * 0.3)).connect(wobble.gain)
        out(amp.connect(wobble))
      },
    },

    string: {
      label: 'Plucked string',
      about: 'A physical string model: upright bass, nylon guitar, harp, koto, palm mutes.',
      level: 0.5,
      params: [
        ...group('String', num('bright', 'Brightness', 0, 1, 0.45), time('decay', 'Ring', 0.15, 8, 2.2), flag('ring', 'Let it ring past the note', false), time('release', 'Damp time', 0.01, 1, 0.08)),
        ...group('Pluck', num('pick', 'Pluck position', 0.03, 0.5, 0.18), num('hard', 'Pluck hardness', 0, 1, 0.5), num('strum', 'Strum spread', 0, 60, 8, 'ms')),
        ...group('Body', num('body', 'Body resonance', 0, 1, 0.5), time('bodyAt', 'Body pitch', 60, 600, 180, 'Hz'), num('double', 'Second string', 0, 25, 0, 'ct')),
      ],
      presets: {
        'Upright bass': {},
        'Nylon guitar': { bright: 0.62, decay: 3, pick: 0.22, hard: 0.6, body: 0.6, bodyAt: 220, strum: 18 },
        'Harp': { bright: 0.75, decay: 5, ring: true, pick: 0.42, hard: 0.35, body: 0.25, strum: 30 },
        'Koto': { bright: 0.9, decay: 2.4, pick: 0.07, hard: 0.95, body: 0.3, bodyAt: 420, strum: 12 },
        'Palm mute': { bright: 0.22, decay: 0.35, pick: 0.12, hard: 0.8, body: 0.7, bodyAt: 120, strum: 0 },
        'Twelve string': { bright: 0.8, decay: 4, ring: true, pick: 0.15, hard: 0.7, body: 0.4, bodyAt: 240, double: 9, strum: 24 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const buffer = cached(k.ctx, ['string', n.midi, p.bright, p.decay, p.pick, p.hard].join(' '), () => string(k.ctx, n.midi, p))
        const t = n.t + (p.strum / 1000) * (((n.midi % 24) + 24) % 24) / 24
        const end = Math.max(n.t + n.length, t + 0.03)
        const stop = p.ring ? t + buffer.duration : Math.min(t + buffer.duration, end + p.release * 1.4 + 0.02)
        const amp = k.gain(0)
        amp.gain.setValueAtTime(L * n.level, t)
        if (!p.ring) amp.gain.setTargetAtTime(0, end, p.release / 5)
        const low = k.filter('lowpass', Math.min(18000, f * 2 ** (2 + 5 * n.level)), 0.5)
        const body = k.peaking(p.bodyAt, 1.2, p.body * 12)
        if (p.double > 0) {
          k.sample(buffer, t, stop).connect(k.gain(0.75)).connect(k.pan(-0.45)).connect(low)
          k.sample(buffer, t + 0.004, stop, 2 ** (p.double / 1200)).connect(k.gain(0.6)).connect(k.pan(0.45)).connect(low)
        } else k.sample(buffer, t, stop).connect(low)
        out(low.connect(body).connect(amp))
      },
    },

    mallet: {
      label: 'Mallet',
      about: 'Struck bars: marimba, vibraphone, kalimba, wood. Rings on its own after the hit.',
      level: 0.5,
      params: [
        ...group('Bar', pick('bar', 'Material', Object.keys(BARS)), num('hard', 'Mallet hardness', 0, 1, 0.4), time('decay', 'Ring', 0.08, 6, 1.1), flag('damp', 'Damp at the end of the note', false)),
        ...group('Body', num('tube', 'Resonator tube', 0, 1, 0.5), num('thump', 'Strike thump', 0, 1, 0.35)),
        ...group('Motor', num('motor', 'Tremolo depth', 0, 1, 0), time('motorRate', 'Tremolo speed', 1, 10, 5, 'Hz')),
      ],
      presets: {
        'Bass marimba': {},
        'Soft marimba': { hard: 0.15, decay: 1.6, tube: 0.8, thump: 0.2 },
        'Vibraphone': { bar: 'vibraphone', hard: 0.5, decay: 4, tube: 0.3, thump: 0.1, motor: 0.5, damp: true },
        'Kalimba': { bar: 'kalimba', hard: 0.6, decay: 1.4, tube: 0.15, thump: 0.5 },
        'Log drum': { bar: 'woodblock', hard: 0.35, decay: 0.45, tube: 0.9, thump: 0.6 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const bar = BARS[p.bar] ?? BARS.marimba
        const ring = p.decay * clamp((196 / f) ** 0.35, 0.4, 2.5)
        const stop = n.t + ring * 1.7 + 0.1
        const parts = []
        bar.ratios.forEach((ratio, i) => {
          if (f * ratio > 16000) return
          const level = bar.amps[i] * (i ? 0.3 + 1.7 * p.hard ** (0.6 + i * 0.5) : 1) * (i ? n.level : 1)
          parts.push(k.osc('sine', f * ratio, n.t, stop).connect(k.strike(level, n.t, ring * bar.ring[i], 0.001 + (1 - p.hard) * 0.004)))
        })
        if (p.tube > 0) parts.push(k.osc('sine', f, n.t, stop).connect(k.strike(p.tube * 0.7, n.t, ring * 1.6, 0.02)))
        if (p.thump > 0) parts.push(k.noise(n.t, n.t + 0.08).connect(k.filter('lowpass', 300 + 5000 * p.hard ** 2, 0.6)).connect(k.strike(p.thump * 0.7, n.t, 0.035, 0.001)))
        const amp = k.gain(L * n.level)
        if (p.damp) {
          amp.gain.setValueAtTime(L * n.level, n.t)
          amp.gain.setTargetAtTime(0, n.t + Math.max(n.length, 0.05), 0.04)
        }
        k.join(parts, amp)
        if (!(p.motor > 0)) return out(amp)
        const fan = k.gain(1 - p.motor * 0.45)
        k.osc('sine', p.motorRate, n.t, stop).connect(k.gain(p.motor * 0.45)).connect(fan.gain)
        out(amp.connect(fan))
      },
    },

    piano: {
      label: 'Felt piano',
      about: 'A dozen sine partials stretched like piano wire, a felted hammer and a slow second decay.',
      level: 0.55,
      params: [
        ...group('Hammer', num('hard', 'Hammer hardness', 0, 1, 0.3), num('felt', 'Felt', 0, 1, 0.6), num('thump', 'Hammer thump', 0, 1, 0.4), num('strike', 'Strike point', 0.05, 0.3, 0.12)),
        ...group('Strings', time('decay', 'Ring', 0.3, 10, 3.5), num('stretch', 'Wire stiffness', 0, 1, 0.3), num('detune', 'Unison beating', 0, 12, 2.5, 'ct'), flag('pedal', 'Sustain pedal', false), time('release', 'Damper', 0.03, 1.5, 0.18)),
      ],
      presets: {
        'Felt': {},
        'Upright': { hard: 0.55, felt: 0.2, thump: 0.5, detune: 5, stretch: 0.5, decay: 2.8 },
        'Bright grand': { hard: 0.8, felt: 0.05, thump: 0.25, detune: 1.5, decay: 5 },
        'Pedal down': { hard: 0.25, felt: 0.7, pedal: true, decay: 6, detune: 3 },
        'Tack bass': { hard: 1, felt: 0, thump: 0.7, stretch: 0.8, decay: 1.6, detune: 4 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const ring = p.decay * clamp((196 / f) ** 0.4, 0.35, 2.2)
        const attack = 0.002 + p.felt * 0.022
        const end = Math.max(n.t + n.length, n.t + attack + 0.01)
        const stop = p.pedal ? n.t + ring * 1.5 + 0.3 : Math.min(n.t + ring * 1.5 + 0.3, end + p.release * 1.4 + 0.02)
        const tilt = clamp(2.5 - 1.7 * p.hard - 0.6 * (n.level - 0.7) + 0.9 * p.felt, 0.5, 4)
        const stiff = p.stretch * 0.0012
        const levels = Array.from({ length: 12 }, (_, i) => (i + 1) ** -tilt * (0.15 + Math.abs(Math.sin(Math.PI * (i + 1) * p.strike))))
        const whole = levels.reduce((a, b) => a + b, 0)
        const parts = []
        levels.forEach((level, i) => {
          const harmonic = i + 1
          const pitch = f * harmonic * Math.sqrt(1 + stiff * harmonic * harmonic)
          if (pitch > 15000) return
          const peak = (level / whole) * 1.6
          const partial = k.gain(0)
          partial.gain.setValueAtTime(0, n.t)
          partial.gain.linearRampToValueAtTime(peak, n.t + attack)
          partial.gain.setTargetAtTime(peak * 0.45, n.t + attack, 0.1)
          partial.gain.setTargetAtTime(0, n.t + attack + 0.25, ring / (1 + 0.5 * i) / 5)
          k.osc('sine', pitch, n.t, stop).connect(partial)
          if (p.detune > 0 && i < 6) k.osc('sine', pitch, n.t, stop, p.detune).connect(k.gain(0.6)).connect(partial)
          parts.push(partial)
        })
        if (p.thump > 0)
          parts.push(k.noise(n.t, n.t + 0.12).connect(k.filter('lowpass', 220 + 1800 * p.hard, 0.7)).connect(k.strike(p.thump * 0.6, n.t, 0.06, 0.002 + p.felt * 0.008)))
        const damper = k.gain(L * n.level)
        if (!p.pedal) {
          damper.gain.setValueAtTime(L * n.level, n.t)
          damper.gain.setTargetAtTime(0, end, p.release / 5)
        }
        k.join(parts, damper)
        out(damper)
      },
    },

    choir: {
      label: 'Voices',
      about: 'A sung vowel: a soft buzz and breath through three formants, from monks to a boys choir.',
      level: 0.9,
      params: [
        ...group('Vowel', num('vowel', 'Vowel  a · e · i · o · u', 0, 4, 3.2), num('size', 'Throat size', 0.75, 1.3, 1.08), num('focus', 'Focus', 0, 1, 0.5), num('drift', 'Vowel drift', 0, 1, 0.3), time('driftRate', 'Drift speed', 0.05, 4, 0.25, 'Hz')),
        ...group('Singers', num('voices', 'Singers', 1, 3, 3, '', 1), num('spread', 'Tuning spread', 0, 30, 11, 'ct'), num('vibrato', 'Vibrato', 0, 40, 9, 'ct'), num('effort', 'Effort', 0, 1, 0.45), num('breath', 'Breath', 0, 1, 0.25), num('chest', 'Chest', 0, 1, 0.5)),
        ...group('Shape', time('attack', 'Attack', 0.01, 2, 0.18), time('release', 'Release', 0.05, 3, 0.5)),
      ],
      presets: {
        'Monks': {},
        'Aah': { vowel: 0, size: 1, voices: 3, vibrato: 14, effort: 0.6, chest: 0.3 },
        'Ooh': { vowel: 4, size: 0.95, effort: 0.3, breath: 0.35, vibrato: 6, attack: 0.3, release: 0.9 },
        'Boys choir': { vowel: 1.6, size: 0.82, effort: 0.35, breath: 0.4, chest: 0.1, spread: 7, vibrato: 4 },
        'Throat': { vowel: 3.6, size: 1.25, focus: 1, drift: 0.9, driftRate: 0.6, voices: 1, vibrato: 0, effort: 0.8, breath: 0.05, chest: 0.6 },
        'Whisper': { vowel: 2, effort: 0.15, breath: 1, chest: 0, voices: 2, attack: 0.4, release: 1.2 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const roll = 2.4 - 1.4 * p.effort
        const buzz = k.wave('buzz ' + roll, Array.from({ length: 64 }, (_, i) => (i + 1) ** -roll))
        const count = Math.round(p.voices)
        const singers = [[[0, 0]], [[-1, -0.5], [1, 0.5]], [[-1, -0.6], [0, 0], [1, 0.6]]][count - 1]
        const sources = singers.map(([turn, side], i) => {
          const singer = k.tone(buzz, f, n.t, stop, turn * p.spread)
          if (p.vibrato > 0) {
            const depth = k.gain(0)
            depth.gain.setValueAtTime(0, n.t + 0.15)
            depth.gain.linearRampToValueAtTime(p.vibrato, n.t + 0.7)
            k.osc('sine', 5.1 + i * 0.35, n.t, stop).connect(depth).connect(singer.detune)
          }
          return singer.connect(k.gain(1 / Math.sqrt(count))).connect(k.pan(side))
        })
        if (p.breath > 0) sources.push(k.noise(n.t, stop).connect(k.filter('highpass', 400)).connect(k.gain(p.breath * 0.35)))
        const throat = k.gain(1)
        k.join(sources, throat)
        const at = p.vowel
        const from = VOWELS[Math.min(3, Math.floor(at))]
        const to = VOWELS[Math.min(3, Math.floor(at)) + 1]
        const sway = p.drift > 0 ? k.osc('sine', p.driftRate, n.t, stop) : null
        const formants = [0, 1, 2].map((i) => {
          const centre = mix(from[i], to[i], at - Math.min(3, Math.floor(at))) / p.size
          const band = k.filter('bandpass', centre, [5, 8, 9][i] * (0.5 + 1.5 * p.focus))
          if (sway && i < 2) sway.connect(k.gain(centre * p.drift * (i ? -0.22 : 0.3))).connect(band.frequency)
          return throat.connect(band).connect(k.gain([1, 0.6, 0.3][i] * (1 + 2 * p.focus)))
        })
        if (p.chest > 0) formants.push(throat.connect(k.filter('lowpass', Math.max(120, f * 2.2), 0.6)).connect(k.gain(p.chest * 0.5)))
        const amp = k.adsr(L * n.level, n.t, end, p.attack, 1, 1, p.release)
        k.join(formants, amp)
        out(amp)
      },
    },

    glass: {
      label: 'Bowed glass',
      about: 'Noise rung through narrow resonators: blown bottles, glass harmonica, wind in a pipe.',
      level: 1,
      params: [
        ...group('Resonators', time('width', 'Breathiness', 0.6, 40, 3, 'Hz'), num('tilt', 'Darkness', 0, 3, 1.3), num('hollow', 'Hollow', 0, 1, 0.3), num('pure', 'Pure tone', 0, 1, 0.25)),
        ...group('Motion', num('shimmer', 'Shimmer', 0, 1, 0.5), time('shimmerRate', 'Shimmer speed', 0.05, 6, 0.4, 'Hz'), num('air', 'Air', 0, 1, 0.15), num('spread', 'Stereo spread', 0, 1, 0.6)),
        ...group('Shape', time('attack', 'Attack', 0.01, 3, 0.25), time('release', 'Release', 0.05, 4, 0.9)),
      ],
      presets: {
        'Glass harmonica': {},
        'Blown bottle': { width: 9, tilt: 1.8, hollow: 0.9, pure: 0.15, air: 0.5, shimmer: 0.3, attack: 0.08, release: 0.4 },
        'Pipe wind': { width: 24, tilt: 0.7, hollow: 0.6, pure: 0, air: 0.7, shimmer: 0.7, shimmerRate: 1.1 },
        'Singing bowl': { width: 0.8, tilt: 0.9, hollow: 0, pure: 0.4, shimmer: 0.8, shimmerRate: 0.15, air: 0, attack: 0.6, release: 3 },
        'Sub hum': { width: 1.5, tilt: 2.6, hollow: 0.2, pure: 0.8, shimmer: 0.2, air: 0, attack: 0.15, release: 0.5 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const wind = k.noise(n.t, stop)
        const parts = []
        for (let harmonic = 1; harmonic <= 6; harmonic++) {
          const centre = f * harmonic
          if (centre > 12000) break
          const q = clamp(centre / (p.width * Math.sqrt(harmonic)), 2, 1500)
          const level = harmonic ** -p.tilt * (harmonic % 2 ? 1 : 1 - p.hollow) * 34 * Math.sqrt(q / centre)
          if (level < 1e-4) continue
          const voiced = k.gain(level)
          if (p.shimmer > 0) k.osc('sine', p.shimmerRate * (1 + 0.37 * harmonic), n.t, stop).connect(k.gain(level * p.shimmer * 0.7)).connect(voiced.gain)
          parts.push(wind.connect(k.filter('bandpass', centre, q)).connect(k.filter('bandpass', centre, q)).connect(voiced))
        }
        if (p.pure > 0) parts.push(k.osc('sine', f, n.t, stop).connect(k.gain(p.pure * 0.5)))
        if (p.air > 0) parts.push(wind.connect(k.filter('highpass', 3500)).connect(k.gain(p.air * 0.04)))
        const amp = k.adsr(L * n.level, n.t, end, p.attack, 1, 1, p.release)
        k.join(parts, amp)
        out(amp.connect(k.pan((((n.midi * 5) % 7) / 3 - 1) * p.spread)))
      },
    },

    fold: {
      label: 'Wavefolder',
      about: 'A sine folded back on itself instead of filtered: woody, metallic, west-coast bass and plucks.',
      level: 0.4,
      params: [
        ...group('Fold', pick('wave', 'Wave', ['sine', 'triangle']), num('fold', 'Folds', 0, 1, 0.25), num('foldEnv', 'Fold on the attack', 0, 1, 0.45), time('foldDecay', 'Fold decay', 0.02, 3, 0.25), num('sym', 'Lopsided', 0, 1, 0.15)),
        ...group('Gate', num('tone', 'Tone', 0, 1, 0.7), num('pluck', 'Gate closes', 0, 1, 0.4), num('sub', 'Clean sine under it', 0, 1, 0.5)),
        ...group('Shape', time('attack', 'Attack', 0.002, 1, 0.004), time('decay', 'Decay', 0.05, 5, 0.7), num('sustain', 'Sustain', 0, 1, 0.6), time('release', 'Release', 0.02, 3, 0.1)),
      ],
      presets: {
        'Wood bass': {},
        'Growl': { fold: 0.6, foldEnv: 0.3, foldDecay: 0.6, sym: 0.5, tone: 0.8, pluck: 0.1, sustain: 0.9 },
        'Bongo pluck': { wave: 'triangle', fold: 0.1, foldEnv: 0.8, foldDecay: 0.08, pluck: 1, decay: 0.3, sustain: 0, sub: 0.2, release: 0.2 },
        'Metal': { fold: 0.85, foldEnv: 0.15, sym: 0.8, tone: 1, pluck: 0, sub: 0.3, sustain: 0.8 },
        'Soft swell': { fold: 0.2, foldEnv: 0, sym: 0.3, tone: 0.5, pluck: 0, attack: 0.3, sustain: 1, release: 0.8, sub: 0.3 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const laps = 6
        const rest = (1 + (laps - 1) * p.fold) / laps
        const drive = k.gain(rest)
        drive.gain.setValueAtTime(Math.min(1, rest + ((laps - 1) * p.foldEnv * n.level) / laps), n.t)
        drive.gain.setTargetAtTime(rest, n.t, p.foldDecay / 3)
        const folder = k.shaper('fold ' + laps, (x) => Math.sin((x * laps * Math.PI) / 2))
        k.osc(p.wave, f, n.t, stop).connect(drive).connect(folder)
        if (p.sym > 0) k.steady((p.sym * 0.5) / laps, n.t, stop).connect(folder)
        const open = Math.min(18000, f * 2 ** (1 + 6 * p.tone))
        const gate = k.filter('lowpass', open, 0.7)
        gate.frequency.setValueAtTime(open, n.t)
        if (p.pluck > 0) gate.frequency.setTargetAtTime(mix(open, f * 1.5, p.pluck), n.t, p.decay / 3)
        const amp = k.adsr(L * n.level, n.t, end, p.attack, p.decay, p.sustain, p.release)
        folder.connect(k.filter('highpass', 25)).connect(gate).connect(amp)
        if (p.sub > 0) k.osc('sine', f, n.t, stop).connect(k.gain(p.sub)).connect(amp)
        out(amp)
      },
    },

    boom: {
      label: 'Sine bass',
      about: 'One sine with a pitch punch, pushed into saturation: 808s, kick-bass, warm subs.',
      level: 0.45,
      params: [
        ...group('Punch', num('punch', 'Pitch punch', 0, 36, 12, 'st', 1), time('punchTime', 'Punch time', 0.005, 0.3, 0.035), num('click', 'Click', 0, 1, 0.15)),
        ...group('Heat', num('drive', 'Drive', 0, 1, 0.35), num('bias', 'Even harmonics', 0, 1, 0.2), time('tone', 'Tone', 80, 6000, 900, 'Hz')),
        ...group('Shape', time('decay', 'Decay', 0.05, 6, 1.2), num('sustain', 'Sustain', 0, 1, 0.7), time('release', 'Release', 0.02, 2, 0.1)),
      ],
      presets: {
        '808': {},
        'Warm sub': { punch: 0, click: 0, drive: 0.12, bias: 0.1, tone: 300, sustain: 1 },
        'Kick bass': { punch: 30, punchTime: 0.06, click: 0.4, drive: 0.5, decay: 0.35, sustain: 0, tone: 1500 },
        'Distorted': { punch: 7, drive: 1, bias: 0.6, tone: 2600, sustain: 0.9 },
        'Rubber': { punch: 19, punchTime: 0.12, drive: 0.25, bias: 0.4, tone: 700, decay: 0.5, sustain: 0.3 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, 0.003, p.release)
        const hot = 1 + p.drive * 14
        const heat = k.shaper('tanh ' + hot, (x) => Math.tanh(x * hot) / Math.tanh(hot))
        k.sweep('sine', f * 2 ** (p.punch / 12), f, n.t, p.punchTime, stop).connect(k.gain(0.7)).connect(heat)
        if (p.bias > 0) k.steady(p.bias * 0.3, n.t, stop).connect(heat)
        const amp = k.adsr(L * n.level, n.t, end, 0.003, p.decay, p.sustain, p.release)
        heat.connect(k.filter('highpass', 22)).connect(k.filter('lowpass', p.tone, 0.6)).connect(k.gain(1 / (1 + p.drive))).connect(amp)
        if (p.click > 0) k.noise(n.t, n.t + 0.02).connect(k.filter('bandpass', 2800, 1.2)).connect(k.strike(p.click * 0.5, n.t, 0.008, 0.0005)).connect(amp)
        out(amp)
      },
    },

    reed: {
      label: 'Reed organ',
      about: 'Free reeds on a bellows: harmonium, accordion, melodica. Beats when the reeds disagree.',
      level: 0.2,
      params: [
        ...group('Reeds', num('reeds', 'Reeds', 1, 3, 2, '', 1), num('musette', 'Reeds disagree', 0, 30, 8, 'ct'), num('low', 'Octave-down reed', 0, 1, 0.3), num('bright', 'Brightness', 0, 1, 0.45), num('hollow', 'Hollow', 0, 1, 0.4)),
        ...group('Bellows', num('bellows', 'Bellows sway', 0, 1, 0.3), time('bellowsRate', 'Sway speed', 0.1, 6, 0.5, 'Hz'), num('scoop', 'Pitch scoop', 0, 60, 14, 'ct'), time('attack', 'Speaks in', 0.01, 1.5, 0.07), time('release', 'Release', 0.03, 2, 0.16)),
      ],
      presets: {
        'Harmonium': {},
        'Accordion': { reeds: 3, musette: 16, low: 0, bright: 0.7, hollow: 0.2, bellows: 0.2, attack: 0.03 },
        'Melodica': { reeds: 1, low: 0, bright: 0.6, hollow: 0.6, bellows: 0.5, bellowsRate: 4.5, scoop: 30, attack: 0.04 },
        'Pump bass': { reeds: 2, musette: 4, low: 0.9, bright: 0.25, hollow: 0.5, bellows: 0.15, attack: 0.05 },
        'Drone box': { reeds: 3, musette: 5, low: 0.6, bright: 0.35, hollow: 0.1, bellows: 0.6, bellowsRate: 0.2, attack: 0.6, release: 1.2 },
      },
      voice: (k, L) => (n, out, p) => {
        const f = hz(n.midi)
        const [end, stop] = span(n, p.attack, p.release)
        const roll = 2.2 - 1.6 * p.bright
        const shape = k.wave(['reed', roll, p.hollow].join(' '), Array.from({ length: 40 }, (_, i) => (i + 1) ** -roll * (i % 2 ? 1 - 0.75 * p.hollow : 1)))
        const count = Math.round(p.reeds)
        const set = [[[0, 0, f]], [[0, -0.4, f], [1, 0.4, f]], [[-1, -0.5, f], [0, 0, f], [1, 0.5, f]]][count - 1].map((reed) => [...reed, 1 / Math.sqrt(count)])
        if (p.low > 0) set.push([0, 0, f / 2, p.low * 0.8])
        const sources = set.map(([turn, side, pitch, level]) => {
          const reed = k.tone(shape, pitch, n.t, stop, turn * p.musette)
          if (p.scoop > 0) {
            reed.detune.setValueAtTime(turn * p.musette - p.scoop, n.t)
            reed.detune.setTargetAtTime(turn * p.musette, n.t, 0.035)
          }
          return reed.connect(k.gain(level)).connect(k.pan(side))
        })
        const box = k.filter('lowpass', 900 + 9000 * p.bright, 0.5)
        k.join(sources, box)
        const amp = k.adsr(L * n.level, n.t, end, p.attack, 1, 1, p.release)
        if (!(p.bellows > 0)) return out(box.connect(amp))
        const sway = k.gain(1 - p.bellows * 0.3)
        k.osc('sine', p.bellowsRate, n.t, stop).connect(k.gain(p.bellows * 0.3)).connect(sway.gain)
        out(box.connect(amp).connect(sway))
      },
    },
  }

  const defaults = (id) => Object.fromEntries(engines[id].params.map((param) => [param.id, param.value]))

  // One voice per engine, called as the synth's own are, with the engine's settings last.
  function voices(kit) {
    const k = tools(kit)
    return Object.fromEntries(
      Object.entries(engines).map(([id, engine]) => {
        const play = engine.voice(k, engine.level)
        const base = defaults(id)
        return [id, (note, out, tone, params) => play(note, out, { ...base, ...params })]
      }),
    )
  }

  window.instruments = { engines, defaults, voices }
})()
