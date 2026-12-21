# SP0256

Experiments with the SP0256-AL2 allophones.

## Allophone Workbench

A small web page for stitching the chip's allophones together and hearing the result,
plus an English → allophone converter built on the NRL letter-to-sound rules (the same
rule family General Instrument used in the CTS256A-AL2 text-to-speech companion chip).

Browsers won't load the samples from `file://`, so serve the folder:

```bash
python3 -m http.server 8256 --bind 127.0.0.1
```

then open <http://127.0.0.1:8256/>.

### Files

- `index.html`, `style.css` — the page
- `js/allophones.js` — the 64 allophones, chip addresses, example words
- `js/audio.js` — sample loading, stitching, playback, WAV export
- `js/nrl-rules.js` — the NRL letter-to-sound rules (NRL Report 7948, 1976)
- `js/text2allophone.js` — rule engine, number spelling, exception words, and the
  phoneme → allophone mapping (context-dependent choices like KK1/KK2/KK3)

### Notes

- The samples were recorded without the chip's usual 2-pole output filter; the page adds a
  switchable 5 kHz low-pass.
- The "Crystal" slider imitates changing the chip's 3.12 MHz clock (pitch and speed together).
- Pauses PA1–PA5 aren't in the sample pack; they're generated as silence (10/30/50/100/200 ms).
- `Allophones/GOT.wav` is GG1.

Samples: *SP0256-AL2 Sample Pack* by Sebastian Tomczak, CC BY-NC 3.0 (see `Allophones/Allophones.md`).

## Speaking from the command line, and Claude Code's voice

`tools/speak.mjs` speaks text through the same samples, with no browser (macOS, via `afplay`):

```bash
node tools/speak.mjs "Hello, I am a talking computer."
```

Options: `--codes "HH1 EH LL AX OW"`, `--clock 0.8`, `--smooth 12`, `--no-filter`,
`--out file.wav`, `--show` (print the allophones).

`tools/speak-hook.mjs` is a Claude Code **Stop hook** that speaks the first sentences of Claude's
reply at the end of each turn. It isn't switched on in the repo; to use it, add this to
`.claude/settings.json` in your checkout:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/tools/speak-hook.mjs\"",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Even then it stays silent unless the project root has a `.speak-enabled` file (git-ignored):

```bash
touch .speak-enabled
```

The file can hold options as JSON, e.g. `{"maxChars": 400, "clock": 0.9, "smooth": 12}`.
Code blocks, links, paths and markdown are stripped; all-capital words with no vowels are spelled
out ("N R L"). The last thing it said, or why it stayed quiet, is in
`$TMPDIR/sp0256-speak-hook.log`.
