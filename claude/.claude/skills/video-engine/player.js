;(() => {
  const RENDER = new URLSearchParams(location.search).has('render')
  const BAR = 44

  const sheet = document.createElement('style')
  sheet.textContent = `
    html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
    .stage { position: absolute; left: 0; top: 0; overflow: hidden; transform-origin: 0 0; }
    .cut { position: absolute; inset: 0; overflow: hidden; visibility: hidden; }
    .cut.is-on { visibility: visible; }
    .cut, .cut *, .cut *::before, .cut *::after {
      animation-play-state: paused !important;
      animation-fill-mode: both !important;
    }
    .demo-bar { position: fixed; left: 0; right: 0; bottom: 0; height: ${BAR}px; display: flex; gap: 12px;
      align-items: center; padding: 0 12px; box-sizing: border-box; background: #16181d; color: #d7dae0;
      font: 13px/1 ui-monospace, Menlo, monospace; }
    .demo-bar button { font: inherit; color: inherit; background: #2a2e37; border: 0; border-radius: 4px;
      padding: 6px 10px; cursor: pointer; }
    .demo-bar input[type=range] { accent-color: #ff7a1a; }
    .demo-bar .demo-scrub { flex: 1; }
    .demo-bar output { white-space: nowrap; min-width: 15ch; }
  `
  document.head.append(sheet)

  let stage, cuts, size, lines, duration
  let now = 0
  const errors = []
  const scenes = []

  function layout() {
    const base = Number(stage.dataset.rate ?? 1)
    let at = 0
    lines = cuts.map((el, i) => {
      const rate = base * Number(el.dataset.rate ?? 1)
      const wall = Number(el.dataset.duration) / rate
      const line = { n: i + 1, el, rate, start: at, end: at + wall, hold: Number(el.dataset.hold ?? 0) / rate }
      at += wall
      return line
    })
    duration = at
  }

  function seek(t) {
    now = Math.min(Math.max(t, 0), duration)
    for (const line of lines) {
      const local = now - line.start
      const last = line.n === lines.length
      const on = local >= 0 && (now < line.end + line.hold || last)
      line.el.classList.toggle('is-on', on)
      line.on = on
      line.local = local * line.rate
      if (on) for (const a of line.el.demoAnimations) a.currentTime = line.local * 1000
    }
    for (const draw of scenes) draw(now, lines)
    return now
  }

  const cutAt = (t) => lines.findLast((line) => t >= line.start) ?? lines[0]

  function fit() {
    const scale = RENDER ? 1 : Math.min(innerWidth / size.width, (innerHeight - BAR) / size.height)
    stage.style.width = `${size.width}px`
    stage.style.height = `${size.height}px`
    stage.style.transform = `scale(${scale})`
    stage.style.left = RENDER ? '0' : `${(innerWidth - size.width * scale) / 2}px`
  }

  function controls() {
    const bar = document.createElement('div')
    bar.className = 'demo-bar'
    bar.innerHTML = `
      <button type="button" class="demo-play">play</button>
      <input class="demo-scrub" type="range" min="0" step="0.001" value="0" aria-label="Time">
      <output class="demo-time"></output>
      <label>rate <input class="demo-rate" type="range" min="0.25" max="2" step="0.05"></label>
      <output class="demo-rate-out"></output>`
    document.body.append(bar)
    const play = bar.querySelector('.demo-play')
    const scrub = bar.querySelector('.demo-scrub')
    const time = bar.querySelector('.demo-time')
    const rate = bar.querySelector('.demo-rate')
    const rateOut = bar.querySelector('.demo-rate-out')
    let playing = false
    let from = 0

    // The sound is the clock while it plays, so the picture cannot drift from it.
    const speaker = new AudioContext()
    let track, voice, origin
    fetch('out/audio.wav')
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject()))
      .then((bytes) => speaker.decodeAudioData(bytes))
      .then((buffer) => (track = buffer))
      .catch(() => {})
    const hush = () => {
      voice?.stop()
      voice = null
    }
    const sound = () => {
      hush()
      if (!playing || !track || now >= track.duration) return
      const playingNow = speaker.createBufferSource()
      playingNow.buffer = track
      playingNow.connect(speaker.destination)
      playingNow.onended = () => {
        if (voice === playingNow) voice = null
      }
      origin = speaker.currentTime - now
      playingNow.start(0, now)
      voice = playingNow
    }

    const draw = () => {
      scrub.max = String(duration)
      scrub.value = String(now)
      time.textContent = `cut ${cutAt(now).n}  ${now.toFixed(2)} / ${duration.toFixed(2)} s`
      rateOut.textContent = `data-rate="${Number(stage.dataset.rate ?? 1).toFixed(2)}"`
    }
    const tick = (stamp) => {
      if (!playing) return
      seek(voice ? speaker.currentTime - origin : now + (stamp - from) / 1000)
      from = stamp
      if (now >= duration) toggle()
      draw()
      requestAnimationFrame(tick)
    }
    const toggle = () => {
      playing = !playing
      play.textContent = playing ? 'pause' : 'play'
      if (!playing) return hush()
      if (now >= duration) seek(0)
      speaker.resume()
      sound()
      from = performance.now()
      requestAnimationFrame(tick)
    }
    const jump = (step) => {
      const n = cutAt(now).n + step
      seek(lines[Math.min(Math.max(n, 1), lines.length) - 1].start)
      sound()
      draw()
    }

    play.addEventListener('click', toggle)
    scrub.addEventListener('input', () => {
      seek(Number(scrub.value))
      sound()
      draw()
    })
    rate.value = stage.dataset.rate ?? '1'
    rate.addEventListener('input', () => {
      const line = cutAt(now)
      const authored = (now - line.start) * line.rate
      stage.dataset.rate = rate.value
      layout()
      const moved = lines[line.n - 1]
      seek(moved.start + authored / moved.rate)
      sound()
      draw()
    })
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement) return
      if (event.key === ' ') toggle()
      if (event.key === 'ArrowLeft') jump(-1)
      if (event.key === 'ArrowRight') jump(1)
    })
    addEventListener('resize', fit)
    draw()
  }

  const ready = new Promise((resolve) => addEventListener('load', resolve)).then(async () => {
    stage = document.querySelector('.stage')
    if (!stage) throw new Error('no .stage element')
    cuts = [...stage.querySelectorAll(':scope > .cut')]
    if (!cuts.length) throw new Error('no .cut elements in .stage')
    const [width, height] = (stage.dataset.size ?? '1920x1080').split('x').map(Number)
    size = { width, height }
    cuts.forEach((el, i) => {
      if (!(Number(el.dataset.duration) > 0)) errors.push(`cut ${i + 1}: data-duration must be a positive number`)
      el.demoAnimations = []
    })
    await document.fonts.ready
    await Promise.all(
      [...document.images].map((img) =>
        img.decode().catch(() => errors.push(`image failed to load: ${img.getAttribute('src')}`)),
      ),
    )
    for (const a of document.getAnimations()) a.effect?.target?.closest('.cut')?.demoAnimations.push(a)
    layout()
    fit()
    seek(0)
    if (!RENDER) controls()
    return {
      size,
      duration,
      errors,
      cuts: lines.map(({ n, start, end, hold, rate }) => ({ n, start, end, hold, rate })),
    }
  })

  window.demo = { ready, seek, onSeek: (draw) => scenes.push(draw) }
})()
