---
name: demo-video
description: Make a product demo video from one HTML page - numbered cuts animated with CSS, canvas or WebGL, stepped frame by frame in a headless browser and encoded to mp4, so every render is identical. Use when asked for a demo video, an animated walkthrough, a launch clip or a screen-recording-style promo of an app. Stills come from a capture script driving the real app; the page frames, zooms and captions them.
allowed-tools: Bash(node ~/.claude/skills/demo-video/demo.mjs:*)
---

# demo-video

A video is one directory holding one `page.html`. `demo.mjs` sets a single time value on the page for each frame, screenshots it, and pipes the frames to ffmpeg.

```bash
node ~/.claude/skills/demo-video/demo.mjs <info|sheet|render|preview> <dir> [options]
```

Run it from a project root that has `@playwright/test`, as `measure-ui` does. `render` needs `ffmpeg` on PATH.

| Command | Result |
| --- | --- |
| `info` | The timeline as JSON: stage size, duration, each cut's start and end. |
| `sheet` | `out/sheet.png`: three frames per cut (0.3 s in, the middle, the last). |
| `render` | `out/demo.mp4`. |
| `preview` | Prints a URL serving the page with a scrubber and a rate slider. Run it in the background. |

| Option | Default | Use |
| --- | --- | --- |
| `--cuts A-B` | all | `sheet` and `render` only these cuts, e.g. `4` or `2-5`. |
| `--fps N` | `30` | Frame rate. |
| `--scale N` | `1` | Output pixels per stage pixel: `0.5` for a draft, `2` turns a 1920x1080 stage into 4K. |
| `--thumb PX` | `640` | Sheet frame width. |
| `--out FILE` | `<dir>/out/...` | Output path. |
| `--page FILE` | `page.html` | Page inside the directory. |
| `--port N` | `4400` | Preview port. |

Exit 1 names what the page got wrong: a missing image, a script error, a cut without a duration. Exit 2 is a usage error.

## The page

`example/` holds two references, a captioned walkthrough in CSS alone (`page.html`) and a motion piece with canvas and a WebGL shader (`flash.html`, run with `--page flash.html`): copy `example/` to a new directory outside any product repo and edit it.

```html
<script src="/_player.js"></script>
<main class="stage" data-size="1920x1080" data-rate="1">
  <section class="cut" data-cut="1" data-duration="3.5">…</section>
  <section class="cut" data-cut="2" data-duration="6" data-hold="0.6">…</section>
</main>
```

- A cut is a `.cut` child of `.stage`. Cuts play in document order and are numbered from 1; `data-cut` repeats that number for CSS selectors and for the human, who says "change cut 4".
- `data-duration` is the cut's length in seconds. `data-hold` keeps it on screen that much longer, under the next cut, so the next cut can fade or slide in over it.
- Motion is CSS `animation` only, with delays and durations in seconds from the cut's start. The player pauses every animation and sets its time, and forces `animation-fill-mode: both`, so an element shows its first keyframe until its delay ends and its last one afterward.
- Several moves on one element go in one `@keyframes` with percent stops, each stop carrying its own `animation-timing-function`: a second animation's first keyframe would apply from the cut's start.
- Canvas and WebGL draw from `demo.onSeek((time, cuts) => …)`, called on every frame: `time` is the video's seconds, and `cuts[n - 1]` gives cut n's `on` and `local`, its seconds since the cut began as authored. The callback draws that instant from its arguments alone. A WebGL context needs `preserveDrawingBuffer: true`; a canvas placed in `.stage` outside every cut stays on screen for the whole video.
- Nothing may depend on the clock: no `transition`, no `setTimeout`, no `requestAnimationFrame`, no `<video>`, no `display: none` on an animated element.
- `data-rate` on `.stage` scales the whole video's speed, and on a cut that cut's: `0.8` plays 25% longer. Change pacing there, never by editing every keyframe.

## Stills

Footage is the real app, captured by a script, at `deviceScaleFactor: 2`. `example/capture.mjs` boots core's fake stack on its own port, signs in as the seeded customer, and writes `captured/*.png`; run it from a core checkout root. A new video gets its own `capture.mjs` that imports `launch` from `~/.claude/skills/demo-video/browser.mjs`.

`captured/` and `out/` are gitignored: stills of a product stay out of this repo.

Position a zoom or a highlight in the still's own CSS pixels, on a wrapper that holds the `<img>` and the overlay together, as `.shot` does in the example.

## Loop

1. Write or edit one cut.
2. `sheet --cuts N`, then Read the PNG. One image shows the cut's entrance, middle and end. Fast motion needs more frames: `render --cuts N --scale 0.25 --out <scratch>/n.mp4`, then `ffmpeg -i <scratch>/n.mp4 -vf "fps=2,tile=7x2" -frames:v 1 <scratch>/n.png`.
3. Pacing is the human's call: start `preview`, give them the URL, and copy the `data-rate` they settle on into the page.
4. `render --scale 0.5` for a draft, `render` or `render --scale 2` for the final.

## Tests

From a project root with Playwright: `node --test ~/.claude/skills/demo-video/test-demo.mjs`.
