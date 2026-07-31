# Break Stretcher

A browser tool that runs drum breaks through an Akai S1000-style timestretch and
exports sliced 16-bit WAVs for the Dirtywave M8. Built for jungle/DnB sample prep:
load a folder of breaks, mangle them, place slice points, batch out a zip.

## Running it

```
npm start                    # http://localhost:8787
```

**You cannot `open index.html` any more.** The page loads `src/main.mjs` as a
native ES module, and browsers refuse module imports over `file://` — you get a
blank page and a CORS error in the console. Serve it over HTTP. `serve.mjs` is a
~40-line `node:http` static server with no dependencies; that is the whole
reason it exists.

There is still no bundler and no runtime dependency. `index.html` holds markup
and CSS; the JS lives in `src/` as plain ES modules that browsers load directly.
File decode goes through the Web Audio API (`decodeAudioData`); every DSP
operation is plain `Float32Array` arithmetic. Web Audio is used *only* for
decoding and preview playback, never for processing.

Tests need Node 18+:

```
npm test          # unit — pure functions, no browser
npm run test:smoke   # end-to-end in headless Chrome (needs `npm start` running)
```

`npm test` has no dependencies. `npm run test:smoke` drives real Chrome over the
DevTools Protocol and needs Chrome installed at the standard macOS path (override
with `CHROME_PATH`).

## Deploying

Static hosting on Cloudflare Workers — the DSP runs client-side, so Cloudflare
only serves files.

```
npm run build     # copies index.html + src/ into dist/
npm run preview   # wrangler dev against dist/
npm run deploy    # wrangler deploy
```

`build.mjs` is a file copy, not a bundle. Its only job is keeping `CLAUDE.md`,
`test/`, and `wrangler.jsonc` out of the published directory — `dist/` is the
deployable surface and nothing else should end up there.

**The DSP deliberately does not run server-side.** A Worker-side stretch endpoint
would need a WASM decoder to replace `decodeAudioData` and would have to fit
inside the per-request CPU limit — a folder of long breaks is exactly the case
that blows it. Client-side processing also means audio never leaves the machine.

## The one thing to understand before changing the DSP

**The algorithm is supposed to sound broken. The artifacts are the product.**

The S1000's timestretch (OS 2.0, 1990) is plain overlap-add: chop the sample into
fixed-length splices, crossfade them, repeat splices to lengthen or drop them to
shorten. It does *no* correlation search, so splice boundaries land at arbitrary
points in the waveform's period. The resulting phase discontinuities are the
metallic shimmer that defined jungle — Higher State of Consciousness, RipGroove,
every timestretched Amen in 1994.

Modern time-stretchers (Rubber Band, élastique, phase vocoders) spend all their
engineering eliminating exactly this. **Do not "improve" the stretch quality.**
Specifically, do not add:

- windowing beyond the existing crossfade ramps
- pitch-synchronous splice sizing in `cyclic` mode
- spectral or phase-vocoder processing anywhere
- transient preservation in `cyclic` mode

If output sounds smooth and clean, that is a regression. The `intell` mode exists
as the deliberate escape hatch — it's WSOLA with a correlation search, matching
the S1000's INTELL mode, which the manual describes as varying the interpolation
rate according to sample content. Improvements to smoothness belong there and
nowhere else.

## Architecture

```
index.html          markup + CSS only; loads src/main.mjs as a module
src/
  dsp/
    stretch.mjs     stretch, resample, crunch, processChannel,
                    resolveParams, processBuffer
    transients.mjs  detectTransients, MAX_SLICES
    util.mjs        clamp
  wav.mjs           encodeWav, mixdown
  zip.mjs           crc32, zipParts, makeZip
  ui/
    state.mjs       the S global, AC() audio context, $() lookup
    waveform.mjs    buildPeaks, draw
    slices.mjs      currentSlices, setSlices, evenSlices
  main.mjs          DOM wiring: file handling, preview, export, controls
build.mjs           copies index.html + src/ -> dist/
serve.mjs           node:http dev server
```

**`src/dsp/`, `src/wav.mjs`, and `src/zip.mjs` touch no browser APIs.** They are
pure functions over typed arrays and are imported directly by the unit tests. Keep
them that way — it is what makes the DSP testable in Node and what would let a
Worker or a Web Worker reuse them unchanged.

`resolveParams(controls, sr)` replaced the old DOM-reading `readParams()`. The
caller assembles a plain object (`main.mjs:controls()` reads the panel) and passes
values in; the DSP never reaches into the document.

Two seams worth knowing:

- **`slices.mjs` notifies via `onSlicesChanged()` rather than calling `draw()`.**
  `waveform.mjs` imports `currentSlices` from `slices.mjs`, so a direct call back
  into the renderer would be a circular import. `main.mjs` registers the listener.
- **`makeZip()` wraps `zipParts()`.** `zipParts` returns raw byte chunks so tests
  can walk the layout without depending on `Blob`; only `makeZip` touches Blob.

`window.__stretcher` is exposed at the end of `main.mjs` purely so the smoke test
can push an `AudioBuffer` through the pipeline without synthesising file drops.
It is a test seam, not API.

Signal chain, per channel, in `processChannel()`:

```
stretch  ->  resample (transpose)  ->  crunch (bit depth + rate)
```

Order matters. Crunch is last so bit reduction quantises the final signal rather
than getting smoothed by later interpolation.

## Invariants

These are load-bearing. Each one has a test; if you change the behaviour,
change the test deliberately rather than deleting it.

**1. The crossfade must sum to unity.**
`hopOut = splice - xfade`, so grain *g*'s fade-out region overlaps grain *g+1*'s
fade-in region exactly. Linear ramps sum to 1.0 across that overlap. The test
pushes constant DC 1.0 through and asserts the output stays flat within 0.03.
An inverted or misindexed ramp shows up as periodic dips at the splice rate —
audible as a click train, easily mistaken for "authentic Akai grit." This bug was
in the first implementation; the DC test is what caught it.

**2. Slice positions live in processed-sample space, not source space.**
Slices index the *output* of the DSP chain. `reprocess()` rescales existing
markers by the length ratio when parameters change (`f.lastLen`). If you add a
processing stage that changes length, that rescale must still hold, or exported
cue points drift.

**3. The WAV layout is constrained by the M8's parser, not by the RIFF spec.**
The M8 reads slices from standard `cue ` chunks but its parser is strict:

- chunk order is exactly `fmt `, then optional `cue `, then `data`
- **nothing may follow `data`** — the parser rejects trailing chunks
- no `LIST`/`INFO` chunks anywhere
- `cue ` size field is `4 + 24*n`, i.e. eight less than the chunk's total byte
  length. Writing `total - 4` is a classic error that breaks slice reads.
- each cue point: `dwName = i+1`, `fccChunk = "data"`, `dwChunkStart = 0`,
  `dwBlockStart = 0`, `dwSampleOffset = frame index`

Do not add `adtl` labels, `smpl` loop chunks, or metadata "while you're in there."
The test walks the output with a deliberately strict sequential parser and asserts
the chunk order string is exactly `fmt ,cue ,data`.

**4. Slice count caps at 128.** `setSlices()` truncates. The M8's own auto-slicing
tops out at 32 for transient/silence modes and around 128 for even division.

**5. Parameter rows share one grid geometry.**
`.row` is `grid-template-columns: 88px minmax(0,1fr) 52px` — label, control, value.
Both `.pgrid` columns inherit it, which is the only reason controls align across
columns. Rows without a value readout get `.row--full` so the control spans into
the third track. Do not convert `.row` back to flexbox; alignment stops being
structural and starts being coincidental. `input[type=range]` needs `margin: 0`
or browsers add 2px and knock sliders out of line with selects.

## Testing

`test/stretcher.test.mjs` imports the real modules from `src/`. The old `grab()`
string-scraper that pulled functions out of `stretcher.html` is **gone**, and with
it the constraint that every tested function stay top-level with an unindented
closing brace. Nest and refactor freely; just keep `src/dsp/`, `src/wav.mjs`, and
`src/zip.mjs` free of browser APIs so they stay importable in Node.

`test/smoke.mjs` covers what unit tests structurally cannot: that `index.html`
actually loads its module graph, that a decoded `AudioBuffer` survives the DSP
chain *in a browser*, and that the buttons are wired to the functions. It drives
headless Chrome over the DevTools Protocol — no Playwright, no dependency — and
writes `test/smoke.png`. **Look at that screenshot**; a page can load with zero
console errors and still render nothing.

Unit coverage:

- stretch output length across ratios 0.5 / 1.0 / 2.0 / 3.5
- no NaN or Inf in output
- peak stays in 0.5–1.2 (catches both cancellation and runaway summing)
- DC-through-crossfade flatness for both linear and equal-power curves
- resample length for +12 and -12 semitones
- bit-depth quantisation level count
- RIFF header, RIFF size == filesize-8
- cue chunk field-by-field, strict chunk ordering, nothing after `data`
- plain export omits `cue ` entirely
- stereo channel count and block align, stereo-to-mono mixdown
- zip local header, EOCD signature and entry count
- `resolveParams` ms→frames, xfade percentage, semitone→rate, mode→intell
- 4-bit quantisation survives the full chain (proves crunch stays last)
- `processBuffer` channel count and length on an AudioBuffer-shaped object
- transient count on a synthetic click track, ascending order, 128 cap
- `crc32` against the known value for a single zero byte

Smoke coverage (`npm run test:smoke`): module graph loads with no console errors,
canvas gets sized, stretch ratio holds in-browser, LCD readouts update, exported
header is `RIFF/WAVE/fmt /cue `, and Divide / Transients / Clear / Reset are wired.

Not covered: pointer interaction (drag-to-move, alt-click-to-delete), transient
detection *quality* (inherently subjective), and whether the M8 hardware actually
reads the files. **Put one exported WAV on the SD card and confirm slices appear
before trusting a batch of fifty.**

## Known gaps

Roughly in the order I'd tackle them:

- **Batch runs on the main thread.** `btnAll` yields with `setTimeout(0)` between
  files so the UI doesn't freeze outright, but a folder of long breaks stutters.
  Moving `processBuffer` into a Web Worker pool is the clear next step — and now
  that `src/dsp/` is a browser-API-free ES module, a worker can `import` it
  directly with no extraction or duplication.
- **No undo on slice edits.** Alt-clicking the wrong marker means redoing it.
- **`intell` correlation search steps 2 samples at a time** for speed. Fine on
  drums, slightly coarse on tonal material.
- **No per-file parameter overrides.** Batch applies one settings snapshot to
  everything. Per-file params would mean a settings object on each queue entry.
- **No preset save/recall.** Would need serialising the control values; there's
  no persistence layer at all right now.
- **Slice preview doesn't audition individual slices** — playback is whole-file only.
- **No loop point (`smpl` chunk) support.** The M8 reads loop markers too. Note
  invariant 3 before adding it: chunk placement is constrained.

## Reference material

> **Not in this repo.** `reference/` is described below but has never been
> committed — it is untracked locally or lives elsewhere. Don't go looking for it
> in a fresh clone; either restore it or drop this section.

`reference/` holds the abandoned first approach: driving the PotenzaDSP Amigo
VST3 headlessly via Spotify's `pedalboard`. It was dropped because Amigo is an
instrument, not an effect, so each break has to be loaded into the sampler and
triggered by MIDI — and the sample path isn't an automatable parameter. The
scripts work around that by swapping files through a fixed path and restoring a
saved plugin state blob.

These are kept for one genuinely useful purpose: **A/B validation.** Render the
same break through real Amigo and through this tool, then compare. That's the
only way to check how close the emulation actually is. `amigo_probe.py` dumps the
plugin's parameter list and state; `amigo_batch.py` renders a folder. Needs
`pip install pedalboard mido` and an authorised Amigo install.

## Conventions

- Two-space indent, semicolons, double quotes in JS.
- No frameworks, no bundler, no dependencies. If a change seems to need a library,
  it probably needs less code instead.
- CSS custom properties for all colour and type; the palette is at the top of the
  `<style>` block. The visual direction is an S1000 front panel: putty-grey
  chassis, recessed backlit LCD in yellow-green, one red accent. Canvas drawing
  can't read CSS variables, so `draw()` hardcodes `#1a2108` and `#b4c24e` — keep
  those in sync with `--lcd-ink` and `--lcd` by hand.
- Copy is sentence case, active voice, and names what a control does rather than
  how it's implemented.
