# Demo clip

`tasklog.gif` (no sound, for the repo README to embed) and `tasklog.mp4` (with sound) are rendered from `src/page.html` and `src/score.json` by the `video-engine` skill. Run these from the repo root, with `ffmpeg` on PATH; `demo.mjs` finds Playwright from its working directory, so the first line steps into any directory that has `@playwright/test` installed. Renders land in the ignored `src/out/`.

```bash
demo=$PWD/docs/demo
(cd <dir-with-playwright> && node ~/.claude/skills/video-engine/demo.mjs motion "$demo/src" && node ~/.claude/skills/video-engine/demo.mjs render "$demo/src")
cp "$demo/src/out/demo.mp4" "$demo/tasklog.mp4"
ffmpeg -i "$demo/tasklog.mp4" -vf fps=15,scale=960:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff "$TMPDIR/tasklog-palette.png"
ffmpeg -i "$demo/tasklog.mp4" -i "$TMPDIR/tasklog-palette.png" -lavfi "fps=15,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" -loop 0 "$demo/tasklog.gif"
```

The GIF must stay under 8 MB. Every frame that changes in full costs the GIF its frame-to-frame compression, so the terminal cuts hold the camera still and move only what the cut is showing.
