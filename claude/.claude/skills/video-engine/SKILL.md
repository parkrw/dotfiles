---
name: video-engine
description: Make a product demo video from one HTML page and one score - numbered cuts animated with CSS, canvas or WebGL, stepped frame by frame in a headless browser, with music and sound effects synthesised from score.json, encoded to mp4 so every render is identical. Use when asked for a demo video, an animated walkthrough, a launch clip or a screen-recording-style promo of an app, or for music and sound effects on a video that already exists. Stills come from a capture script driving the real app; the page frames, zooms and captions them.
allowed-tools: Bash(node ~/.claude/skills/video-engine/demo.mjs:*)
---

# video-engine

A video is one directory holding a `score.json` and a `page.html`. `demo.mjs` synthesises the score to a wav, sets a single time value on the page for each frame, screenshots it, and pipes frames and sound to ffmpeg.

```bash
node ~/.claude/skills/video-engine/demo.mjs <score|audio|fit|info|sheet|strip|motion|render|preview|lab> <dir> [options]
node ~/.claude/skills/video-engine/demo.mjs help [command]
```

Run it from a project root that has `@playwright/test`, as `measure-ui` does. `audio`, `render`, `motion` and a video file need `ffmpeg` on PATH. `help <command>` and `<command> --help` print that command's options. Run one command at a time: two started together each launch a browser, and both hung.

| Command | Result |
| --- | --- |
| `score` | A starting `score.json` in the house style, or the one `--style` names, one section per `role:bars` in `--sections`. |
| `audio` | `out/audio.wav` from `score.json`, then its measures: loudness, peak, each band's share of the energy, each section's time and level, silences, and each cut's beat and nearest hit. |
| `fit` | The tempos whose beats an existing video's cuts land on, best first, and how far each cut is from its beat. |
| `info` | The timeline as JSON: stage size, duration, each cut's start and end. |
| `sheet` | `out/sheet.png`: three frames per cut (0.3 s in, the middle, the last). |
| `strip` | `out/strips/cut-NN.png`: ten frames across one second around each cut's entrance, or `at-T.png` around each `--at` time. |
| `motion` | A row per cut (seconds, share of frames with no change, longest hold, peak change), then every dead hold, stall and jump with its time. |
| `render` | `out/demo.mp4`, with the score's sound when there is a `score.json`. |
| `preview` | Prints a URL serving the page with a scrubber and a rate slider, playing `out/audio.wav` with the picture. Run it in the background. |
| `lab` | Prints a URL serving the sound lab: the score played live in the browser beside the picture, every track's mix and each pitched track's instrument adjustable, written into `score.json` on a button. Run it in the background. |

| Option | Default | Use |
| --- | --- | --- |
| `--cuts A-B` | all | Only these cuts, e.g. `4` or `2-5`. |
| `--fps N` | `30` | Frame rate. |
| `--scale N` | `1` | Output pixels per stage pixel: `0.5` for a draft, `2` turns a 1920x1080 stage into 4K. |
| `--audio FILE` | the score | `render` with this sound file instead, such as a track a person made. |
| `--silent` | off | `render` without sound. |
| `--video FILE` | the page | `audio` takes its cuts from this video's hard cuts and writes `out/<name>-sound.mp4`; `lab` shows it beside the sound. |
| `--apply` | off | `lab` writes its draft into `score.json` and exits. |
| `--sections LIST` | none | `score` lays out these sections, e.g. `intro:2,break:6,drop:4,peak:8,tail:4`. |
| `--style NAME` | `house` | `score` writes this style: `house`, `funk`, `deep` or `halftime`. |
| `--bpm A-B` | `80-140` | Tempos `fit` tries; one tempo prints that tempo's table. |
| `--thumb PX` | `640`, `320` for `strip` | Frame width in a sheet or strip. |
| `--at T[,T...]` | cut entrances | `strip` around these times in seconds; `fit` these times. |
| `--window S` | `1` | Seconds each strip covers. |
| `--frames N` | `10` | Frames in each strip, five to a row. |
| `--dead S` | `2` | Seconds without change that make a hold dead in `motion`. |
| `--json` | off | `audio`, `fit` and `motion` print JSON. |
| `--out FILE` | `<dir>/out/...` | Output path; a directory for `strip`. |
| `--page FILE` | `page.html` | Page inside the directory. |
| `--port N` | `4400` | Preview or lab port. |

Exit 1 names what the page or the score got wrong: a missing image, a script error, a cut without a duration, an unknown sound, a cue for a cut that is not there. Exit 2 is a usage error.

`strip`, `motion` and `fit` also take a video file in place of the directory: a reference clip to measure for pacing, or an earlier render. A video has no cuts of its own, so each hard cut found starts a numbered shot. `audio` takes a sound or video file to measure.

## The score

```json
{
  "bpm": 112,
  "sections": [{ "name": "intro", "bars": 4 }, { "name": "build", "bars": 8 }],
  "tracks": [
    { "name": "kick", "sound": "kick", "patterns": { "four": { "steps": "x... x... x... x..." } }, "play": { "build": "four" } },
    { "name": "chords", "sound": "pad", "gain": -4,
      "patterns": { "am": { "bars": 2, "notes": [[0, ["A3", "C4", "E4"], 8]] }, "f": { "bars": 2, "notes": [[0, ["F3", "A3", "C4"], 8]] } },
      "play": ["am", "f"] }
  ],
  "sfx": [
    { "sound": "riser", "cut": 3, "length": 2 },
    { "sound": "impact", "cut": 3, "gain": -3 },
    { "sound": "key", "cut": 2, "offset": 0.4, "repeat": 18, "every": 0.06 }
  ]
}
```

- `sections` lay the music out in bars, end to end. `audio` prints each one's start and end in seconds.
- A track plays one `sound`. A pattern is `bars` long (default 1) and holds `notes`, each `[beat, pitch, beats long, level]` with the beat counted from 0, or `steps`, a string spread evenly over the pattern: `x` a hit, `X` an accent, `o` a ghost note, `.` a rest, spaces ignored. A pitch is a name (`F#3`), a MIDI number, or a list for a chord; `pitch` on a pattern is the pitch of its steps.
- `play` names the pattern for each section, or a list of patterns played in turn; a track left out of a section rests there. A string or list in place of the object plays in every section.
- A track on an instrument (`"sound": "organ"`) takes that instrument's settings in `params`; the lab writes them. A cue on an instrument takes `params` too. Any pitched track takes `octave`, a whole number of octaves up or down, and `repeat`, a number of beats: a longer note is struck again that often.
- Track mix: `gain` in dB, `pan` from -1 to 1, `reverb` and `delay` from 0 to 1, `duck` (how far each kick pushes the track down, 0 to 1) and `tone` (brightness, 0 to 1).
- An `sfx` cue takes its time from one of `cut` (that cut's entrance), `section`, `bar` (with `beat`), or `at` in seconds, plus `offset` seconds. A cue on a cut follows the cut when the page is retimed. `repeat` and `every` play it again at that spacing, each one varied a little: key presses under typed text.
- Score-wide: `swing` from 0 to 0.5, `human` (0 makes every note exact; 1 is the default drift in time and level), `seed`, `lufs` (default -16), `offset` (seconds before bar 1).
- `duck` follows every `kick` track, heard or not: one at `gain` -80 pumps the pads where the music has no kick.
- A cue's variation is seeded by its place in `sfx`, and a track's drift by its place in `tracks`. Add new ones at the end: one put earlier changes how each later one sounds, typed keys included.

| Kind | Sounds |
| --- | --- |
| Pitched | `pad`, `keys`, `pluck`, `bell`, `bass`, `sub` |
| Instruments, pitched, set in the lab | `organ`, `fm`, `string`, `mallet`, `piano`, `choir`, `glass`, `fold`, `boom`, `reed` |
| Drums | `kick`, `snare`, `clap`, `hat`, `openhat`, `rim`, `shaker` |
| Swells, which end on their time | `whoosh`, `riser`, `reverse` |
| Hits, which start on it | `impact`, `drop`, `click`, `tick`, `pop`, `key` |

Any sound works as a track or as a cue. Every sound is synthesised, so two renders of one score are the same bytes.

Write the music as a person would arrange it:

- Three or four parts at once, and fewer under a voice-over or dense text. A part that rests makes its return an event.
- Give sections different parts, not one loop at rising volume: the `level` column in `audio` should move between sections.
- Keep `kick` and `bass` or `sub` off the same step, or `duck` the bass. Keep pads above C3.
- Vary note levels and leave rests in step strings. A string of sixteen `x` is the machine sound.
- Use sound effects sparingly and mark only what moves: a swell into a cut, a hit on it, a click or key under the pointer or the text. Check each one against a `strip` of the frame it marks.

Nothing here can hear. `audio` shows that the mix is balanced and that hits land on cuts; whether it is good is the human's call, from `preview`. A track a person made goes in with `render --audio FILE`; `audio FILE` measures it.

## The lab

`lab <dir>` is where the human changes the sound by ear. It plays the score live in the browser, looping any run of its sections, with the page beside it seeked to the sound's clock; `--video FILE` shows a video file there instead, its hard cuts timing the cues. A cue timed by a cut the picture lacks stays silent in the lab.

- Every track has mute, solo, level, room, echo and duck, and a light that is on while it sounds. The effects play as one row with mute and solo.
- A pitched track also takes an octave, a repeat for long notes and an instrument with its own sliders and starting points: tonewheel organ (`organ`), two-operator FM (`fm`), plucked string (`string`), mallet (`mallet`), felt piano (`piano`), voices (`choir`), bowed glass (`glass`), wavefolder (`fold`), sine bass (`boom`) and reed organ (`reed`). A new instrument starts at the level of the sound it replaces. "Surprise me" sets every slider at random and "Mutate" nudges each from where it is.
- Record takes what the keyboard plays over the loop, on the computer's keys or the ones drawn in the dock, as notes on the chosen track: snapped to a sixteenth, an eighth, a quarter or not at all, each as long as its key was held. "Add a part" makes a new track to record onto, on an instrument or one drum. Undo takes back the last pass, and a click on a recorded note in the roll removes it. The roll shows the chosen track over the loop, the score's notes in grey and recorded ones in amber.
- "Click" is a metronome, heard in the lab alone. "As in the score" plays every track as `score.json` has it, to compare.
- Changes are a draft in `<dir>/lab.json` until "Write to the score", or `lab <dir> --apply`, moves them into `score.json`. A new part becomes a track at the end. Recorded notes join the section's own in a pattern named `<section> take`, as long as the section. A track's draft stays in `lab.json`, unwritten, once the score's own settings for that track change under it.

After a write, run `audio` and remux or `render`: the mp4 holds the old sound until then. The instruments are in `instruments.js`.

## House style

`score <dir> --sections intro:2,lift:2,groove:4,break:6,drop:4,peak:8,light:6,outro:2,tail:4` writes the music the human approved: progressive house at 128 bpm in D minor, with a pad that pumps against the kick, a pluck arp on a dotted delay that brightens from section to section, chord stabs off the downbeat and a pluck lead. It writes no sound effects and leaves a score that is already there alone. Start a new video's sound from it unless the human asks for another kind of music; `house.json` beside this file holds the parts.

| Role | Plays |
| --- | --- |
| `intro` | Pad and a dark arp, no drums. |
| `lift` | Kick, a pulsing bass and the arp. |
| `groove` | `lift` with the pumping pad, offbeat hat and shaker. |
| `break` | Pad and a thin arp, then a snare roll through its last two bars. |
| `drop` | Kick, clap, hats, held bass, bright arp and chord stabs. |
| `peak` | `drop` with the lead, an eight-bar hook. |
| `light` | `drop` with half the stabs and no shaker. |
| `outro` | `peak`, for a bar or two before the tail. |
| `tail` | No drums: held pad, thin arp and a slow keys line. |

The sound effects follow the same taste:

- Typed text is the one loud effect. Type one character on every sixteenth note, with a `key` cue under each at `gain` 0 (`every` is a quarter of a beat), in a `break`. The break's snare roll and a `riser` two bars long then carry it into the `drop`.
- Every other cue sits at -11 dB or lower. With the keys on top, `audio` reports loudness a couple of dB under target; leave it there.
- No `whoosh` and no `reverse`: a swipe between shots takes no sound.
- No `tick` and no `bell`: both sting. Keep a lead below C6.
- `pop` is a bloop: once or twice in a video at most.
- A run of marks, such as one per hovered card, is a quiet `pluck` on a different note of the chord each time, panned left and right in turn.
- A pointer click is a `key` at -6. An `impact` marks the drop and the closing cut, and nothing else.

### The funk style

`score <dir> --style funk --sections open:2,enter:4,loop:4,build:4,bright:2,peak:2,drop:4,break:2,drop:4,outro:2` writes the other music the human approved, for a product walkthrough: 100 bpm in A Dorian, a chopped funk loop that starts muffled and is let out of its filter a section at a time, under a pad that pumps against the kick and an arp on a dotted echo. One part arrives per section, so the level climbs about 5 dB from `open` to `drop`. Use it when the human asks for this sound or for a slower, funkier video; `funk.json` holds the parts.

| Role | Plays |
| --- | --- |
| `open` | Pad, a plucked motif on a dotted echo and a deep sine, no drums. |
| `enter` | `open` with the kick, a light hat and a rolling bass in place of the sine. |
| `loop` | Kick, hat, rolling bass, dark pad and the funk loop, muffled. |
| `build` | The loop a step brighter, with the clap, an off-beat bass and a muffled arp. |
| `bright` | `build` a step brighter, with driving hats and the open hat. |
| `peak` | Everything open, a walking bass and the shaker. |
| `drop` | `peak` with the melody, long notes in the middle of the keyboard. |
| `break` | No kick: pad, the muffled loop and arp, a light hat. Put it under the text that comes before the video's one big press. |
| `outro` | No drums: a held chord, one fading bar of the arp and a long sine. |

Its sound effects, where they differ from the list above:

- The music sits low, at `lufs` -22.3, and the typing is the loudest thing in the video. Set every other cue against the typing's `gain`: a headline's words 0 to -5 under it, a pointer press -6, a typed digit inside the app -9 to -14, a badge or a stamp's hat -4, a swipe's `whoosh` -23, the `impact` on the big press -19.
- Typed text is typed as a person types: about eight characters a second, the gaps uneven, a longer one after each word, the first letter of a word harder, and a `kick` at -18 under each space. One `key` a character, each its own cue with its own `gain` and `pan`, never `repeat`: a run at one spacing is a machine gun. No `click` and no `rim` in it.
- A headline that arrives a word at a time takes `key`, `rim`, `key`, `click`, a sixteenth apart, panned left and right in turn.
- A badge that pops onto the screen is one closed `hat`. A stamp is a `key` and a `hat` on the beat, where the music's kick is the thud under it. The "ready" mark is one `openhat`. None of them takes a pitched note: a `keys` or `pluck` note a badge, in key or not, was turned down, and so was a rising run of them.
- A new part arrives on a `reverse` swell one bar long, at -26, in place of a drum fill; the style writes none, so add one at each `section` where a part enters. A `whoosh` under a swipe is allowed here, at -23.
- A sonar ping is a `bell` at E5 with `reverb` 1, struck eight times at once at -24 each so it rings nearly pure, then again a beat and two beats later at -34 and -42. Not `sub`: its chirp reads as a toy.
- Keep every melody at or below D5.

What the human turned down on the way, in any style: trance, lo-fi, a `riser` into the drop, a snare roll as the only build, an effect taken out when it could have been re-voiced, and a first bar that plays a loop on a strict grid with nothing held under it.

And the picture:

- About 70 seconds. The opening cut is two bars: the name and two or three words.
- A component on show holds for at least three beats.
- Show the site before apps built with it: the home page scrolling, a component page, a docs page. A scrolling page rests at each stop.

### The deep style

`score <dir> --style deep --sections drone:3,rise:4,groove:4,carry:4,lift:4,peak:4,turn:4,outro:4,end:2` writes a third music the human approved, for a product reel: 120 bpm in A Dorian, bass-heavy progressive house that opens on one held chord and keeps its kick back until well into the video. Every pattern is one four-bar chord loop, so give each section four bars, the opening three and the close two.

| Role | Plays |
| --- | --- |
| `drone` | One held low chord and a bass drone, each bar louder than the last, with far-off plucked chords. No drums. |
| `rise` | The chord loop starts: the pad swells, the plucked chords step closer, a light hat in the last bar. |
| `groove` | Pad, plucked chords, hats and the drone. Kick, sine, rolling bass and open hat enter together in its last bar. |
| `carry` | Kick, sine, rolling bass, pumping pad, plucked chords, hats and a shaker. |
| `lift` | `carry` with a soft clap. |
| `peak` | `lift` with a brighter pad and a slow motif in the middle of the keyboard. |
| `turn` | `peak` that thins over its last two bars into the outro: funk bass and muffled stabs in, motif, clap and bright pad out. |
| `outro` | Kick, open hat, shaker, sine, an octave-jumping funk bass, muffled chord stabs and the plucked chords. |
| `end` | No drums: one held chord and a long bass note. |

How it is arranged, which the human asked for a note at a time:

- The chord loop runs unbroken from `rise` to `end`. Size the sections in whole loops and let the cuts fall inside them: a loop that restarts at a cut, most of all mid-bar, is the jolt the human hears as a jarring transition. Cue effects by `cut`, so they follow the picture.
- One part enters or leaves at a time, a bar or two before the cut it belongs to, never on it. Nothing in the music changes at a cut the picture dissolves through.
- The kick, the sine and the rolling bass arrive together, on a change in the picture: a wipe from light to dark, a new scene. Put `groove` so its last bar starts there.
- Nothing melodic above G4, and no `bell`: high parts were turned down as bad sounding. No `keys` outside `turn` and `outro`: alone, they read as a robotic piano.
- No chord holds a note a semitone from another: a major seventh voiced under its root was the "something off".

Its sound effects, where they differ from the house list:

- Typed text has a hand-set time for each key, the same numbers in the page and in the score: bursts inside a word, a longer gap before a dot or an `@`, fourteen keys a second at most. Each key is its own `key` cue with its own `gain` and `pan`; a word's first key is 2 dB up and punctuation 3 dB down. About a third carry a `pop` between A1 and G2 at -7 under the key as its body, and some a `click` at -14 a tenth of a second later as its release. Enter is a harder `key` over a `pop` at A1. The typing peaks above everything else in the video.
- A `whoosh` under a wipe or a card sits at -17 or lower, and a `reverse` at -12 or lower: louder was turned down twice.
- A run of marks, such as one per dealt card, is a short `whoosh` at -20 with a `tick` at -9. A rising run of pitched `pop` was turned down as cheesy.
- An `impact` under a slammed word sits at -14. No `impact` and no drum fill on the cut into a montage: a `riser` two seconds long at -13 ends on the bar the full groove lands.
- The sonar ping the human liked is a `sub` at E4, 0.16 s long with `reverb` 0.8, then four more 0.75 s apart, each 6 dB quieter and a little wetter.

### The half-time style

`score <dir> --style halftime --sections open:3,rise:6,type:3,build:3,drop:8,hook:8,theme:6,tail:5` writes a fourth music the human approved, after calling the house style too fast twice: the same 128 bpm in D minor, so a picture cut to house bars keeps its beats, played at half the pace. The kick lands on beats 1 and 3 and the clap on 3, each chord holds two bars, and the pads pump twice a bar. One progression runs from `rise` to `tail`, so give each section the size above and let the cuts fall inside them; `halftime.json` holds the parts.

| Role | Plays |
| --- | --- |
| `open` | One held chord, each bar louder, with a bass drone from its second bar and two far-off motif notes in its last. No drums. |
| `rise` | Kick on 1 and 3, a saw bass note on 2 and 4, pad and a slow saw motif on a dotted echo, all opening bar by bar. A light open hat in the last two bars. |
| `type` | The break under typed text: one kick on its first beat, then pad, motif and drone. |
| `build` | Kick on 1 and 3 again and bass on 2 and 4, then eighth notes and a snare roll in the last bar. |
| `drop` | Kick, held bass, saw root, pumping pad and the open motif. Open hat on 2 and 4 from bar 3, clap on 3 and an octave-jumping bass riff with chord stabs from bar 5, shaker from bar 7. |
| `hook` | `drop` without the riff and stabs, with the melody: long saw notes doubled an octave down. |
| `theme` | `drop` with the riff and stabs and no melody, thinning over its last two bars. |
| `tail` | No drums: held pad, a few motif notes and a slow keys line. |

How it is arranged, which the human asked for a version at a time:

- The slower feel comes from fewer notes at the same tempo: no sixteenth-note part, a motif of two or three notes a bar, hats on quarter notes, 67 kicks in 42 bars.
- No `pluck` in the music: a pluck lead was "so claude sounding". The motif is short `pad` notes and the melody long ones, nothing above E5.
- The melody plays in `hook` and nowhere else. The human liked it there and turned it down when it also played from the second cut on.
- `rise` leads into the typed text as a build with kick and bass that stops on one kick as the terminal appears. A `riser` into that cut was turned down, and so was a rise with neither kick nor bass.
- From the drop the kick runs an eight-bar cycle: bars 3 and 7 skip beat 3, and bars 4, 6 and 8 add a soft kick an eighth note before the next bar. Extra kicks on top of four to the bar were turned down.
- A silent `kick` track pumps the pads on beats 1 and 3 where no kick is heard, and on every beat under the typing.

Its sound effects are the house list's, with the `riser` into the drop and the `impact` on it at -14, the closing `impact` at -17 and each hovered card's `pluck` at -14.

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
- Nothing may depend on the clock: no `transition`, no `setTimeout`, no `requestAnimationFrame`, no `<video>`, no `<audio>`, no `display: none` on an animated element.
- `data-rate` on `.stage` scales the whole video's speed, and on a cut that cut's: `0.8` plays 25% longer. A stage rate moves every cut off the score's beats, so with a score change the pace with `bpm` and the cut durations.

## Text

Featured text is what a cut puts on screen to be read: a title, a caption, a callout, typed text. Text inside a still that the cut does not point at is not featured.

Every featured text stays whole on screen long enough for a viewer at a normal reading speed to read it twice in full. Normal is 3 words a second, so the hold is words x 2 / 3 seconds: six words need 4 s. The hold runs from the frame the text's entrance ends, for typed text its last character, to the frame its exit begins. Texts on screen together add their words.

When a text does not fit its hold, cut words or lengthen the cut by whole beats. Never shorten the hold.

## Stills

Footage is the real app, captured by a script, at `deviceScaleFactor: 2`. Each video gets its own `capture.mjs` that imports `launch` from `~/.claude/skills/video-engine/browser.mjs`, drives the app, and writes `captured/*.png`.

Keep `captured/` and `out/` out of version control: stills of a product stay out of any repo.

Position a zoom or a highlight in the still's own CSS pixels, on a wrapper that holds the `<img>` and the overlay together.

## Loop

A new video starts with its sound:

1. Write `score.json`: the tempo, the sections, the parts. `score` writes the house style's to start from, or with `--style funk`, `--style deep` or `--style halftime` that style's. Run `audio` and read the measures. A band far from the others, a section at the same level as the one before, or loudness held under target each names something to change.
2. Write the cuts to the section times `audio` printed: each `data-duration` is a whole number of bars or beats, so every cut enters on a beat.
3. Write or edit one cut. `sheet --cuts N`, then Read the PNG. One image shows the cut's entrance, middle and end. Count the words of each featured text and give it the hold that Text asks for.
4. `strip --cuts N`, then Read the PNG: a transition is judged from its frames in order, never from one still. Shorten `--window` for a fast move.
5. `motion`, then `strip --at <time>` for each entry, and Read it before deciding whether it is a fault. A jump is often a pop with no ease or a frame of empty background between two pages; a hard cut placed inside a cut also lists as one. `motion` does not count words, so check each text's hold against Text yourself; a move too fast stays the human's note.
6. Add the `sfx` cues for what the cuts now show, by `cut` and `offset`. Run `audio` again: `off the beat` should be 0 ms for every cut, and `nearest hit` shows which entrances a sound marks.
7. Pacing and sound are the human's call: start `preview` and give them the URL, or `lab` when it is the sound they want to change.
8. `render --scale 0.5` for a draft, `render` or `render --scale 2` for the final.

A video that already exists gets sound written to it:

1. `fit <dir|video>`. Take a tempo near the top of the list that suits the video's pace; prefer one with more cuts on a bar line. A video whose cuts dissolve or slide has few hard cuts: read its moments off `motion` and a `strip`, and give them to `fit --at`.
2. For a page, move each cut by its `move` where that is a few frames, and leave a cut that will not fit: a cue with `cut` lands on it wherever it falls. A video file's cuts cannot move.
3. Write `score.json` at that tempo, the sections sized so their bar lines fall on the entrances that fit, with a cue on each entrance and on each jump worth marking.
4. `audio <dir>` for a page, then `render`. For a video file, `audio <dir> --video FILE` writes `out/<name>-sound.mp4`.

## Versions

A video's versions are numbered directories under one parent, `demo/v1` then `demo/v2`. A new version never overwrites a file of an earlier one, the current one included: not its page, its score, its stills, or anything in its `out/`.

- Before the first edit, copy the latest version's sources to the next number, `rsync -a --exclude out --exclude '*.mp4' --exclude .git demo/v1/ demo/v2/`, and work only in the copy. Renders and sound stay in the version that made them. Every command writes under the directory it is given, so `audio`, `sheet`, `strip` and `render` then land in the copy's own `out/`.
- Keep every video file a version produces in its `out/`, whatever its name.
- Version control, where the video has it, is one repository at the parent.
- `audio` rewrites `out/audio.wav`, `sheet` `out/sheet.png` and `render` `out/demo.mp4` without asking. To measure or look at an earlier version, give `--out` a path outside its directory.
- An earlier version's directory stays byte for byte as it was until the human says to delete it: its mp4 is the one they approved.
- Start a revision from the last version the human did not turn down, and change only the parts they named. Then print `audio` for both versions, the earlier one with `--out` outside its directory: a section they did not name should read within a decibel of what it did.
- When only the score changed, the picture is the earlier render's: `ffmpeg -i ../v1/out/demo.mp4 -i out/audio.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -shortest out/demo.mp4` takes seconds where `render` takes minutes.

## Tests

From a project root with Playwright: `node --test ~/.claude/skills/video-engine/test-demo.mjs`.
