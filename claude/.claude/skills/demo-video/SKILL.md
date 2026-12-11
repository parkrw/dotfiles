---
name: demo-video
description: Make a product demo video from one HTML page - numbered cuts animated with CSS, canvas or WebGL, stepped frame by frame in a headless browser and encoded to mp4, so every render is identical. Use when asked for a demo video, an animated walkthrough, a launch clip or a screen-recording-style promo of an app. Stills come from a capture script driving the real app; the page frames, zooms and captions them.
allowed-tools: Bash(node ~/.claude/skills/demo-video/demo.mjs:*)
---

# demo-video

A video is one directory holding one `page.html`. `demo.mjs` sets a single time value on the page for each frame, screenshots it, and pipes the frames to ffmpeg.

```bash
node ~/.claude/skills/demo-video/demo.mjs <info|sheet|strip|motion|render|preview> <dir> [options]
node ~/.claude/skills/demo-video/demo.mjs help [command]
```

Run it from a project root that has `@playwright/test`, as `measure-ui` does. `render`, `motion` and a video file need `ffmpeg` on PATH. `help <command>` and `<command> --help` print that command's options.

| Command | Result |
| --- | --- |
| `info` | The timeline as JSON: stage size, duration, each cut's start and end. |
| `sheet` | `out/sheet.png`: three frames per cut (0.3 s in, the middle, the last). |
| `strip` | `out/strips/cut-NN.png`: ten frames across one second around each cut's entrance, or `at-T.png` around each `--at` time. |
| `motion` | A row per cut (seconds, share of frames with no change, longest hold, peak change), then every dead hold, stall and jump with its time. |
| `render` | `out/demo.mp4`. |
| `preview` | Prints a URL serving the page with a scrubber and a rate slider. Run it in the background. |

| Option | Default | Use |
| --- | --- | --- |
| `--cuts A-B` | all | Only these cuts, e.g. `4` or `2-5`. |
| `--fps N` | `30` | Frame rate. |
| `--scale N` | `1` | Output pixels per stage pixel: `0.5` for a draft, `2` turns a 1920x1080 stage into 4K. |
| `--thumb PX` | `640`, `320` for `strip` | Frame width in a sheet or strip. |
| `--at T[,T...]` | cut entrances | `strip` around these times in seconds. |
| `--window S` | `1` | Seconds each strip covers. |
| `--frames N` | `10` | Frames in each strip, five to a row. |
| `--dead S` | `2` | Seconds without change that make a hold dead in `motion`. |
| `--json` | off | `motion` prints every hold, stall, jump and cut as JSON. |
| `--out FILE` | `<dir>/out/...` | Output path; a directory for `strip`. |
| `--page FILE` | `page.html` | Page inside the directory. |
| `--port N` | `4400` | Preview port. |

Exit 1 names what the page got wrong: a missing image, a script error, a cut without a duration. Exit 2 is a usage error.

`strip` and `motion` also take a video file in place of the directory: a reference clip to measure for pacing, or an earlier render. A video has no cuts of its own, so each hard cut found starts a numbered shot.

## The page

A video's directory lives outside any product repo.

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

Footage is the real app, captured by a script, at `deviceScaleFactor: 2`. Each video gets its own `capture.mjs` that imports `launch` from `~/.claude/skills/demo-video/browser.mjs`, drives the app, and writes `captured/*.png`.

Keep `captured/` and `out/` out of version control: stills of a product stay out of any repo.

Position a zoom or a highlight in the still's own CSS pixels, on a wrapper that holds the `<img>` and the overlay together.

## Loop

1. Write or edit one cut.
2. `sheet --cuts N`, then Read the PNG. One image shows the cut's entrance, middle and end.
3. `strip --cuts N`, then Read the PNG: a transition is judged from its frames in order, never from one still. Shorten `--window` for a fast move.
4. `motion`, then `strip --at <time>` for each entry, and Read it before deciding whether it is a fault. A jump is often a pop with no ease or a frame of empty background between two pages; a hard cut placed inside a cut also lists as one. `motion` cannot tell that a hold is too short to read or a move too fast: those stay the human's notes.
5. Pacing is the human's call: start `preview`, give them the URL, and copy the `data-rate` they settle on into the page.
6. `render --scale 0.5` for a draft, `render` or `render --scale 2` for the final.

## Tests

From a project root with Playwright: `node --test ~/.claude/skills/demo-video/test-demo.mjs`.
