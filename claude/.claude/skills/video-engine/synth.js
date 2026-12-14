;(() => {
  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)

  // Math.random would make two renders of one score differ.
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

  // The nodes every voice is built from. live is a context that is playing: its buses connect a
  // source as it arrives, and a swell cannot start before now.
  function kit(ctx, rand, live = false) {
    const white = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
    const grain = white.getChannelData(0)
    for (let i = 0; i < grain.length; i++) grain[i] = rand() * 2 - 1

    const gain = (value) => {
      const node = ctx.createGain()
      node.gain.value = value
      return node
    }
    const filter = (type, frequency, q = 0.7) => {
      const node = ctx.createBiquadFilter()
      node.type = type
      node.frequency.value = frequency
      node.Q.value = q
      return node
    }
    const pan = (value) => {
      const node = ctx.createStereoPanner()
      node.pan.value = value
      return node
    }
    // Chromium adds the connections into one input in an order that changes from run to run, and
    // a float sum depends on its order. No input here takes more than two: a bus joins its
    // sources in pairs, in the order they were added, once every source is known.
    const buses = []
    const bus = (out = gain(1)) => {
      const sources = []
      if (live) return { out, add: (node) => node.connect(out) }
      buses.push({ out, sources })
      return { out, add: (node) => sources.push(node) }
    }
    const flush = () => {
      for (const { sources, out } of buses) join(sources, out)
    }
    const join = (sources, out) => {
      let row = sources
      while (row.length > 2) {
        const next = []
        for (let i = 0; i < row.length; i += 2) {
          if (i + 1 === row.length) next.push(row[i])
          else {
            const pair = gain(1)
            row[i].connect(pair)
            row[i + 1].connect(pair)
            next.push(pair)
          }
        }
        row = next
      }
      for (const node of row) node.connect(out)
    }
    const osc = (type, frequency, from, to, cents = 0) => {
      const node = ctx.createOscillator()
      node.type = type
      node.frequency.value = frequency
      node.detune.value = cents
      node.start(from)
      node.stop(to)
      return node
    }
    const sweep = (type, from, to, start, seconds, stop) => {
      const node = osc(type, from, start, stop)
      node.frequency.setValueAtTime(from, start)
      node.frequency.exponentialRampToValueAtTime(to, start + seconds)
      return node
    }
    const noise = (from, to) => {
      const node = ctx.createBufferSource()
      node.buffer = white
      node.loop = true
      node.start(from, rand() * 2)
      node.stop(to)
      return node
    }
    // 60 dB down after `seconds`.
    const fade = (param, at, seconds) => param.setTargetAtTime(0, at, seconds / 6.9)
    const strike = (level, at, seconds, attack = 0.001) => {
      const node = gain(0)
      node.gain.setValueAtTime(0, at)
      node.gain.linearRampToValueAtTime(level, at + attack)
      fade(node.gain, at + attack, seconds)
      return node
    }
    const swell = (param, from, to, peak, power) =>
      param.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, i) => peak * (i / 63) ** power), from, to - from)
    const cymbal = (t, level, ring, out) =>
      out(noise(t, t + ring + 0.05).connect(filter('highpass', 7000)).connect(strike(0.22 * level, t, ring)))
    // A swell ends on its time, so one asked for at the very start has no room to build.
    const runUp = (t, seconds) => {
      const from = Math.max(live ? ctx.currentTime + 0.01 : 0, t - seconds)
      return t - from < 0.05 ? null : from
    }
    return { ctx, rand, live, gain, filter, pan, bus, join, flush, osc, sweep, noise, fade, strike, swell, cymbal, runUp }
  }

  function voices({ gain, filter, pan, join, osc, sweep, noise, fade, strike, swell, cymbal, runUp }) {
    return {
      pad({ t, length, midi, level }, out, tone) {
        const f = hz(midi)
        const attack = Math.min(0.4, length / 2)
        const end = t + length
        const release = 1.4
        const low = filter('lowpass', 300, 0.5)
        low.frequency.setValueAtTime(300, t)
        low.frequency.linearRampToValueAtTime(700 + 3200 * tone * level, t + attack * 2)
        low.frequency.setTargetAtTime(300, end, release / 4)
        const amp = gain(0)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(0.09 * level, t + attack)
        fade(amp.gain, end, release)
        join(
          [[-12, -0.7], [0, 0], [11, 0.7]].map(([cents, side]) => osc('sawtooth', f, t, end + release, cents).connect(pan(side))),
          low,
        )
        out(low.connect(amp))
      },
      keys({ t, length, midi, level }, out, tone) {
        const f = hz(midi)
        const end = t + Math.max(length, 0.05)
        const stop = end + 0.6
        const amp = gain(0)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(0.14 * level, t + 0.004)
        amp.gain.setTargetAtTime(0.04 * level, t + 0.004, 0.5)
        amp.gain.setTargetAtTime(0, end, 0.08)
        // The 1:1 pair is the body, the 1:14 pair the tine's attack.
        for (const [ratio, depth, decay, rest] of [[1, 1.6, 0.35, 0.2], [14, 0.5, 0.05, 0]]) {
          const carrier = osc('sine', f, t, stop)
          const index = gain(0)
          index.gain.setValueAtTime(f * ratio * depth * level * (0.5 + tone), t)
          index.gain.setTargetAtTime(f * rest, t, decay)
          osc('sine', f * ratio, t, stop).connect(index).connect(carrier.frequency)
          carrier.connect(amp)
        }
        out(amp)
      },
      pluck({ t, length, midi, level }, out, tone) {
        const f = hz(midi)
        const ring = Math.max(0.25, length)
        const low = filter('lowpass', f * 2, 2.5)
        low.frequency.setValueAtTime(Math.min(16000, f * (3 + 16 * tone * level)), t)
        low.frequency.setTargetAtTime(f * 1.5, t, 0.07)
        osc('sawtooth', f, t, t + ring).connect(low)
        osc('square', f, t, t + ring, 7).connect(gain(0.4)).connect(low)
        out(low.connect(strike(0.2 * level, t, ring, 0.002)))
      },
      bell({ t, length, midi, level }, out, tone) {
        const f = hz(midi)
        const ring = Math.max(1.2, length)
        const carrier = osc('sine', f, t, t + ring)
        const index = gain(0)
        index.gain.setValueAtTime(f * 3.5 * (0.6 + 1.6 * tone) * level, t)
        fade(index.gain, t, ring * 0.6)
        osc('sine', f * 3.5, t, t + ring).connect(index).connect(carrier.frequency)
        out(carrier.connect(strike(0.16 * level, t, ring, 0.002)))
      },
      bass({ t, length, midi, level }, out, tone) {
        const f = hz(midi)
        const end = t + Math.max(length, 0.03)
        const low = filter('lowpass', f * 3, 1.2)
        low.frequency.setValueAtTime(f * (3 + 10 * tone * level), t)
        low.frequency.setTargetAtTime(f * 2.5, t, 0.09)
        const amp = gain(0)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(0.3 * level, t + 0.005)
        amp.gain.setTargetAtTime(0, end, 0.02)
        osc('sawtooth', f, t, end + 0.2).connect(low).connect(amp)
        osc('sine', f, t, end + 0.2).connect(gain(1.2)).connect(amp)
        out(amp)
      },
      sub({ t, length, midi, level }, out) {
        const f = hz(midi)
        const end = t + Math.max(length, 0.05)
        const amp = gain(0)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(0.5 * level, t + 0.003)
        amp.gain.setTargetAtTime(0, end, 0.06)
        out(sweep('sine', f * 2.5, f, t, 0.04, end + 0.5).connect(amp))
      },
      kick({ t, level }, out) {
        out(sweep('sine', 170, 47, t, 0.09, t + 0.5).connect(strike(0.95 * level, t, 0.42)))
        out(noise(t, t + 0.02).connect(filter('highpass', 2000)).connect(strike(0.2 * level, t, 0.012, 0.0005)))
      },
      snare({ t, level }, out) {
        out(sweep('triangle', 240, 175, t, 0.05, t + 0.2).connect(strike(0.4 * level, t, 0.12)))
        out(noise(t, t + 0.3).connect(filter('highpass', 1400)).connect(strike(0.45 * level, t, 0.2)))
      },
      clap({ t, level }, out) {
        const amp = gain(0)
        for (const [after, peak] of [[0, 0.3], [0.011, 0.35], [0.022, 0.4]]) {
          amp.gain.setValueAtTime(peak * level, t + after)
          amp.gain.setTargetAtTime(0.05 * level, t + after, 0.003)
        }
        amp.gain.setValueAtTime(0.5 * level, t + 0.033)
        fade(amp.gain, t + 0.033, 0.22)
        out(noise(t, t + 0.4).connect(filter('bandpass', 1300, 1.1)).connect(amp))
      },
      hat: ({ t, level }, out) => cymbal(t, level, 0.05, out),
      openhat: ({ t, level }, out) => cymbal(t, level, 0.35, out),
      rim({ t, level }, out) {
        out(osc('sine', 1750, t, t + 0.05).connect(strike(0.25 * level, t, 0.025)))
        out(osc('triangle', 470, t, t + 0.05).connect(strike(0.3 * level, t, 0.04)))
      },
      shaker({ t, level }, out) {
        out(noise(t, t + 0.2).connect(filter('bandpass', 6500, 1.4)).connect(strike(0.2 * level, t, 0.09, 0.012)))
      },
      whoosh({ t, length, level }, out) {
        const from = runUp(t, length * 0.7)
        if (from === null) return
        const tail = length * 0.3 + 0.1
        const band = filter('bandpass', 250, 1.1)
        band.frequency.setValueAtTime(250, from)
        band.frequency.exponentialRampToValueAtTime(3600, t)
        band.frequency.exponentialRampToValueAtTime(700, t + tail)
        const amp = gain(0)
        swell(amp.gain, from, t, 0.7 * level, 2.2)
        fade(amp.gain, t, tail)
        const side = pan(-0.6)
        side.pan.setValueAtTime(-0.6, from)
        side.pan.linearRampToValueAtTime(0.6, t + tail)
        out(noise(from, t + tail + 0.2).connect(band).connect(amp).connect(side))
      },
      riser({ t, length, midi, level }, out) {
        const from = runUp(t, length)
        if (from === null) return
        const amp = gain(0)
        swell(amp.gain, from, t, 0.45 * level, 2)
        amp.gain.setTargetAtTime(0, t, 0.004)
        const high = filter('highpass', 300, 2)
        high.frequency.setValueAtTime(300, from)
        high.frequency.exponentialRampToValueAtTime(7000, t)
        noise(from, t + 0.05).connect(high).connect(amp)
        sweep('sawtooth', hz(midi), hz(midi) * 4, from, t - from, t + 0.05)
          .connect(filter('lowpass', 2500))
          .connect(gain(0.25))
          .connect(amp)
        out(amp)
      },
      reverse({ t, length, level }, out) {
        const from = runUp(t, length)
        if (from === null) return
        const amp = gain(0)
        swell(amp.gain, from, t, 0.5 * level, 4)
        amp.gain.setTargetAtTime(0, t, 0.003)
        out(noise(from, t + 0.05).connect(filter('highpass', 3500)).connect(amp))
      },
      impact({ t, length, level }, out) {
        out(sweep('sine', 95, 36, t, 0.3, t + length).connect(strike(0.9 * level, t, length)))
        out(noise(t, t + 0.6).connect(filter('lowpass', 1600)).connect(strike(0.5 * level, t, 0.5)))
        out(noise(t, t + 0.1).connect(filter('highpass', 3000)).connect(strike(0.25 * level, t, 0.06)))
      },
      drop({ t, length, midi, level }, out) {
        const amp = gain(0)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(0.6 * level, t + 0.01)
        amp.gain.setTargetAtTime(0, t + length * 0.6, length * 0.15)
        out(sweep('sine', hz(midi) * 4, hz(midi), t, length, t + length + 0.3).connect(amp))
      },
      click({ t, level, vary }, out) {
        out(
          noise(t, t + 0.02)
            .connect(filter('bandpass', 3400 + 800 * vary, 1.6))
            .connect(strike(0.5 * level, t, 0.012, 0.0005))
        )
        out(osc('sine', 1700 + 500 * vary, t, t + 0.03).connect(strike(0.2 * level, t, 0.015, 0.0005)))
      },
      tick({ t, level, vary }, out) {
        out(osc('sine', 3900 + 600 * vary, t, t + 0.03).connect(strike(0.2 * level, t, 0.012, 0.0005)))
      },
      pop({ t, midi, level }, out) {
        out(sweep('sine', hz(midi), hz(midi) * 2.6, t, 0.04, t + 0.1).connect(strike(0.4 * level, t, 0.07, 0.002)))
      },
      key({ t, level, vary }, out) {
        out(
          noise(t, t + 0.04)
            .connect(filter('bandpass', 1100 + 900 * vary, 2.2))
            .connect(strike(0.6 * level, t, 0.022, 0.0005))
        )
        out(osc('sine', 130 + 70 * vary, t, t + 0.06).connect(strike(0.3 * level, t, 0.04, 0.001)))
      },
    }
  }

  // The mix every track and cue plays into: a strip each, the room, the echo and the master.
  function desk({ ctx, rand, live, gain, filter, pan, bus }, plan, out = ctx.destination) {
    const master = bus()
    const glue = ctx.createDynamicsCompressor()
    glue.threshold.value = -16
    glue.knee.value = 12
    glue.ratio.value = 2.5
    glue.attack.value = 0.02
    glue.release.value = 0.25
    master.out.connect(filter('highpass', 28)).connect(glue).connect(out)

    const room = ctx.createConvolver()
    const seconds = 2.4
    const tail = ctx.createBuffer(2, plan.rate * seconds, plan.rate)
    for (let channel = 0; channel < 2; channel++) {
      const data = tail.getChannelData(channel)
      let dark = 0
      // 15 ms of silence first keeps the room behind the dry sound.
      for (let i = Math.round(plan.rate * 0.015); i < data.length; i++) {
        const t = i / plan.rate
        dark += (rand() * 2 - 1 - dark) * (0.08 + 0.9 * Math.exp(-t * 3))
        data[i] = dark * Math.exp((-t * 6.2) / seconds)
      }
    }
    room.buffer = tail
    const roomIn = bus(filter('highpass', 220))
    master.add(roomIn.out.connect(room))

    // An echo on each side in turn. Everything outside the feedback ring reaches it through one
    // node: with a tap on each of two delays in a ring, whichever Chromium pulled first would
    // decide where the ring breaks, and that changes from run to run.
    const hop = plan.beat * 0.75
    const delay = (time) => {
      const node = ctx.createDelay(4)
      node.delayTime.value = time
      return node
    }
    const echoIn = bus()
    const ring = gain(1)
    echoIn.out.connect(delay(hop)).connect(ring)
    ring.connect(delay(hop * 2)).connect(filter('lowpass', 2600)).connect(gain(0.1)).connect(ring)
    master.add(ring.connect(pan(-0.7)))
    master.add(ring.connect(delay(hop)).connect(filter('lowpass', 3200)).connect(gain(0.32)).connect(pan(0.7)))

    const strip = ({ level, side, reverb, delay }) => {
      const input = bus()
      const fader = gain(level)
      const placed = input.out.connect(fader).connect(pan(side))
      master.add(placed)
      const sends = {}
      if (reverb || live) roomIn.add(placed.connect((sends.reverb = gain(reverb))))
      if (delay || live) echoIn.add(placed.connect((sends.delay = gain(delay))))
      return { ...input, fader, ...sends }
    }
    return strip
  }

  // A track's notes as they sound: moved by its octave, and a note longer than its "repeat"
  // struck again every that many beats.
  function notes(track, beat) {
    const step = (track.repeat ?? 0) * beat
    const up = 12 * (track.octave ?? 0)
    return track.notes.flatMap((note) => {
      if (!step || note.length <= step * 1.01) return [{ ...note, midi: note.midi + up }]
      return Array.from({ length: Math.round(note.length / step) }, (_, i) => ({
        ...note,
        midi: note.midi + up,
        t: note.t + i * step,
        length: step * 0.9,
        level: note.level * (i ? 0.8 + 0.06 * ((i * 7) % 3) : 1),
      }))
    })
  }

  let rendered

  async function render(plan) {
    const ctx = new OfflineAudioContext(2, Math.ceil(plan.seconds * plan.rate), plan.rate)
    const k = kit(ctx, random(plan.seed))
    const play = { ...voices(k), ...window.instruments.voices(k) }
    const strip = desk(k, plan)

    for (const track of plan.tracks) {
      const input = strip(track)
      if (track.duck)
        for (const kick of plan.kicks) {
          input.out.gain.setTargetAtTime(1 - track.duck, kick, 0.004)
          input.out.gain.setTargetAtTime(1, kick + 0.03, plan.beat * 0.18)
        }
      for (const note of notes(track, plan.beat)) play[track.sound](note, input.add, track.tone, track.params)
    }
    for (const cue of plan.sfx) play[cue.sound](cue, strip({ ...cue, level: 1, delay: 0 }).add, 0.5, cue.params)
    k.flush()

    const buffer = await ctx.startRendering()
    rendered = [buffer.getChannelData(0), buffer.getChannelData(1)]
    return buffer.length
  }

  const channel = (i) =>
    new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
      reader.readAsDataURL(new Blob([rendered[i]]))
    })

  window.synth = { render, channel, random, hz, kit, voices, desk, notes }
})()
