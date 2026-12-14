# video-engine

The `/video-engine` skill as a Claude Code plugin: a product demo video from one HTML page and one `score.json`, stepped frame by frame in a headless browser, with music and sound effects synthesised from the score, encoded to mp4.

## Install

```
claude plugin marketplace add parkrw/dotfiles
claude plugin install video-engine@parkrw
```

Install it on a machine without the stowed `claude` package: with both, `/video-engine` loads twice.

## Prerequisites

- node.
- `@playwright/test` in the project root the skill runs from.
- `ffmpeg` on PATH for `audio`, `render`, `motion` and a video file.
