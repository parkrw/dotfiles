---
paths: ["karabiner/**"]
---

# Karabiner-Elements (`karabiner/.config/karabiner/`)

The **only** package Stow deploys as a whole-directory symlink rather than folding. Karabiner saves `karabiner.json` by writing a temp file and renaming it over the target, which replaces a file-level symlink with a regular file and silently un-stows it; linking the directory keeps that rename inside the repo. Consequence: everything Karabiner writes lands here, so `automatic_backups/` is gitignored via `karabiner/.config/karabiner/.gitignore`.

`karabiner.json` is **machine-written** — the app rewrites the whole file (sorted keys, 4-space indent) on any UI change, and `profiles[].devices` holds per-machine vendor/product IDs. Edit rules by patching the JSON with a script or through the UI, never by hand-formatting; expect churn in unrelated keys.

Rules are duplicated by design: the durable source is `assets/complex_modifications/vim-nav-layers.json` (what the UI's "Add rule" browser reads), and the active copy lives in `profiles[0].complex_modifications.rules`. Change both, or the next reinstall silently drops the mapping. The asset lacks the Layer 2 media-key (`1`–`0`, `-`, `=`) and Claude-notification (`]`, `s`) rules, so a reinstall from it drops those. Order matters — Karabiner takes the **first** matching manipulator.

Colemak is a macOS input source, not keyboard firmware, so Karabiner sees **physical** QWERTY key codes: write `h`/`j`/`k`/`l` to mean the keys that type Colemak `h`/`n`/`e`/`i`. This cuts both ways — `to` events are re-encoded by the layout too, so `to.key_code: "f"` types `t` under Colemak. **Never emit letter key codes**; use arrows, `home`/`end`, and other layout-independent codes so the mappings survive an input-source switch.

`to` events are also re-interpreted by macOS's own key handling, which is a separate trap from the layout one. A bare `f1` dims the display rather than sending F1, because the F-keys-as-media-keys behaviour applies to Karabiner's virtual keyboard too; emit `f1` with `modifiers: ["fn"]` to reach an app bound to F1. Likewise a `caps_lock` press shorter than roughly 100 ms is dropped, so emitting it needs `hold_down_milliseconds`.

`optional: ["caps_lock"]` is **not** decoration on these rules — it is why they keep working while caps lock is on. An active caps lock is an extra modifier on the `from` event, and an unlisted extra modifier fails the match. A manipulator that lacks it dies the moment caps lock engages, which reads as "the caps-lock toggle turns it on but nothing turns it off". Put it on every layer manipulator.

Selection variants come from `from.modifiers.optional: ["shift", "caps_lock"]` — Karabiner forwards optional modifiers to the `to` event, so one manipulator yields both the move and the `shift` select. Don't add mirrored `shift` manipulators, *except* where the selecting key must emit something different from the moving key (the iTerm2 word/line keys below); those need a `mandatory: ["shift"]` manipulator ordered **before** its unshifted twin.

**Editing `karabiner.json` does not apply it.** The app keeps the config in memory and does not reliably pick up external writes, so a hand-edit must be followed by `launchctl kickstart -k gui/$(id -u)/org.pqrs.service.agent.karabiner_console_user_server`. Two traps if you skip it: you will be testing the previously loaded rules, and the app's next own write can clobber your edit from stale memory. The `console_user_server.log` records only connection chatter — never config loads — so it cannot confirm a reload either way; verify by pressing keys.

Per-device `simple_modifications` are applied **before** `complex_modifications`, which is what makes the corner keys work: `caps_lock` --> `left_control` is why the `Layer 1` rules can match `mandatory: ["control"]`, and physical `left_control` --> `left_option` is why the physical ctrl key gets every Layer 2 mapping (and every left-option Raycast hotkey) for free, with no rule duplicated onto a second `from` key. Add a Layer 2 binding once, in the rules, and both trigger keys pick it up. The corollary is that a complex rule can no longer see a physical `left_control` at all — the disabled `Vim 1/11`..`11/11` layer toggles on tapping `left_control` and would not fire if re-enabled.

Layer 3 uses `right_option` the same way, to open apps with `software_function.open_application`; right option with its eight keys types no accented character.

Layer 2 uses `left_option` as a plain mandatory modifier. A held non-modifier key as the layer trigger (variable set on `to`, cleared by `to_after_key_up`, `to_if_alone` for the tap) was tried with `Tab` and rejected: the manipulator did not engage and the held key just auto-repeated.

Terminal keys have several encodings and oh-my-zsh binds only some of them: `khome`/`kend` cover the application-cursor forms (`^[OH`/`^[OF`) but leave `^[[H`/`^[[F` and the `^[[1~`/`^[[4~` family on `undefined-key`, which reads as "home/end silently does nothing" whenever the terminal is not in application mode. `shift-select.zsh` binds all of them; bind every form rather than assuming a mode.

iTerm2 gets its own manipulators (ordered first, `frontmost_application_if`) because a terminal has no selection to forward: word/line moves become `ctrl`+arrow and `home`/`end`, and the shifted variants emit sequences that the zsh widgets in `omz/.oh-my-zsh/custom/shift-select.zsh` turn into a `REGION_ACTIVE` selection. Two encoding constraints pin those choices: iTerm2's left option is set to `Esc+` (so left-option combos arrive ESC-prefixed, not as an xterm modifier), and `tmux.conf` binds `C-S-Left`/`C-S-Right` to `swap-window`, so `ctrl`+`shift`+arrow never reaches the shell. Word-select therefore emits **right** option + shift + arrow (`^[[1;4D`/`^[[1;4C`). Changing either setting means re-checking these.

The `Vim 1/11`..`11/11` rules are a third-party `vim_mode` layer gated on the `vim_mode` variable (toggled by tapping `left_control`). All eleven, and the `HHKB: tap left_control` toggle rule before them, are `"enabled": false`. They precede the `Layer 1`/`Layer 2` rules and would capture bare `h j k l` if switched on.
