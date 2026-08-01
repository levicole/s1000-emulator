# Break Stretcher

A browser tool that runs drum breaks through an Akai S1000-style timestretch and
exports sliced 16-bit WAVs for the Dirtywave M8. Built for jungle/DnB sample prep:
load a folder of breaks, mangle them, place slice points, batch out a zip.

## Running it

```
npm start                    # vite dev server, http://localhost:8787
```

**You cannot `open index.html`.** It is a Vite entry point — the real work is
`src/main.jsx`, and the page needs the dev server (or a build) to resolve the
module graph and JSX. Serve it.

The UI is React 19. The DSP is not: `src/dsp/`, `src/wav.mjs`, and `src/zip.mjs`
are plain ES modules over typed arrays with no imports from React, no DOM, and no
Web Audio. File decode goes through the Web Audio API (`decodeAudioData`); every
DSP operation is plain `Float32Array` arithmetic. Web Audio is used *only* for
decoding and preview playback, never for processing.

Tests need Node 18+:

```
npm test          # both suites
npm run test:dsp  # DSP only — pure node, zero dependencies
npm run test:ui   # store + components, vitest + jsdom
npm run test:watch
```

`npm run test:dsp` is deliberately still a dependency-free script that runs under
bare `node` and calls `process.exit`. That is why vitest's `include` names its two
files explicitly instead of globbing `test/` — globbing pulls in the DSP suite and
its `process.exit` tears down the vitest worker.

## Deploying

Static hosting on Cloudflare Workers — the DSP runs client-side, so Cloudflare
only serves files.

```
npm run build     # vite build -> dist/
npm run preview   # wrangler dev against dist/
npm run deploy    # wrangler deploy
```

`dist/` is the deployable surface: `index.html` plus a hashed JS and CSS bundle.
`CLAUDE.md`, `test/`, and `wrangler.jsonc` sit outside Vite's root copy and cannot
leak into it. The old `build.mjs` file-copy script is gone — Vite's `outDir` does
the same job.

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
index.html          Vite entry; a <div id="root"> and one module script
src/
  dsp/
    stretch.mjs     stretch, resample, crunch, processChannel,
                    resolveParams, processBuffer
    transients.mjs  detectTransients, MAX_SLICES
    util.mjs        clamp
  wav.mjs           encodeWav, mixdown
  zip.mjs           crc32, zipParts, makeZip
  styles.css        the whole panel; imported by main.jsx
  main.jsx          createRoot + <App />
  ui/
    params.mjs      PARAMS: every control's range, default, formatter
    store.mjs       reducer over files + slices. Pure, no React
    useStretcher.mjs  the hook: decode, debounced reprocess, preview, export
    App.jsx         panel layout
    Controls.jsx    Row + Control, driven by PARAMS
    Waveform.jsx    canvas render + pointer editing
    Queue.jsx       drop zone + file list
vite.config.mjs     build + vitest config
```

**`src/dsp/`, `src/wav.mjs`, and `src/zip.mjs` touch no browser APIs and import
nothing from React.** They are pure functions over typed arrays, imported directly
by the DSP tests. Keep them that way — it is what makes the DSP testable in bare
Node and what would let a Worker or a Web Worker reuse them unchanged.

The React layer is deliberately thin over that core, in three tiers:

- **`params.mjs` is the single source of truth for controls.** Range, default,
  and readout formatter in one place. Adding a knob is one line here. The old code
  spread this across HTML attributes, a `fmt` table, a `LIVE` id list, and a
  hardcoded defaults object in the reset handler — four edits, and the reset
  defaults could silently drift from the markup defaults.
- **`store.mjs` is a pure reducer.** Every state transition the UI can cause is a
  case in it, so file-removal index math and slice rescaling are testable without
  rendering anything. It holds invariants 2 and 4.
- **`useStretcher.mjs` owns everything impure**: the AudioContext, decode, the
  debounced reprocess effect, preview, and export.

Two seams worth knowing:

- **`dspControls()` in `params.mjs` is the boundary between panel and DSP.** It
  maps panel values onto exactly what `resolveParams` consumes and drops UI-only
  params (`sens`, `sliceN`, `chans`, `wcue`), so changing those never invalidates
  a processed buffer. The reprocess effect keys off `DSP_KEYS` for the same reason.
- **`makeZip()` wraps `zipParts()`.** `zipParts` returns raw byte chunks so tests
  can walk the layout without depending on `Blob`; only `makeZip` touches Blob.

Canvas drawing in `Waveform.jsx` stays imperative on purpose. React has nothing
useful to add to a `fillRect` loop; the peak cache lives in a ref and is dropped
when the audio changes.

### Panel performance

**`Control`, `Waveform`, and `Queue` are memoised, and it is load-bearing.**
Dragging one slider changes one key in `params`, but `App` re-renders and would
otherwise recreate and reconcile all thirteen controls plus the canvas per input
event.

Two things keep those memos effective; both are easy to break by accident:

- **`setParam` must stay a stable `useCallback`.** A fresh `onChange` identity
  per render makes every `Control` re-render and the memo pointless.
- **`App` uses a module-level `NO_SLICES` constant, not a literal `[]`.** An
  inline fallback is a new array every render and defeats `Waveform`'s memo on its
  own.

### Changing the panel

Adding or changing a control is one edit in `params.mjs` (range, default,
formatter) plus one `<Control id="…">` in `App.jsx`. Do not add `useState` to a
panel component, do not read values out of the DOM, and do not hand-roll a `.row`
— go through `Row`/`Control` so invariant 5 holds.

Layout and colour live in `src/styles.css`; the palette is the `:root` block at
the top. After any visible change, **run the app and look at it** — `npm start`,
then open the page. jsdom stubs canvas, so the component tests cannot tell you the
panel renders. A screenshot caught two regressions during the React port that all
28 tests passed straight through.

If the panel feels laggy, **profile before optimising the DSP — it is almost
certainly not the DSP.** Measured on a 4s break with a 25-event drag: the stretch
is ~4ms, the canvas redraw ~1ms, and the debounce correctly collapses 25 events
into one reprocess. Production drags cost ~0.8ms median per event with no long
tasks.

**Dev-mode drags are meaningfully slower than production, and that is expected.**
React's development build hands every created element to DevTools' props
serialiser (`addObjectToProperties` / `addValueToProperties`); before memoisation
that was ~145ms of ~185ms of real work in one drag. The remainder comes from
`App`'s own element tree and is stripped from the production bundle. Confirm any
lag against `npm run build && npx vite preview` before restructuring components to
chase it.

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
`.row` in `src/styles.css` is `grid-template-columns: 88px minmax(0,1fr) 52px` —
label, control, value. Both `.pgrid` columns inherit it, which is the only reason
controls align across columns. Rows without a value readout get `.row--full` so the
control spans into the third track. Do not convert `.row` back to flexbox; alignment
stops being structural and starts being coincidental. `input[type=range]` needs
`margin: 0` or browsers add 2px and knock sliders out of line with selects.

The geometry is emitted in exactly one place — the `Row` component in
`Controls.jsx`. Do not hand-roll a row in a panel or special-case a width there;
keep the geometry in the stylesheet and go through `Row`.

## Testing

Three suites, in descending order of how much they'd hurt to lose.

`test/stretcher.test.mjs` (`npm run test:dsp`) imports the real modules from `src/`
and runs under bare `node` with no dependencies. It is untouched by the React port,
which is the point: the DSP has no UI coupling to break. Keep `src/dsp/`,
`src/wav.mjs`, and `src/zip.mjs` free of browser APIs so it stays that way.

`test/store.test.mjs` covers the reducer — file-queue index math, slice
normalisation, and the length rescale. This layer used to be imperative code inside
`main.mjs` and was structurally untestable.

`test/app.test.jsx` renders the real `<App />` in jsdom: the panel draws, every
`PARAMS` control and action button exists, readouts track their sliders, Reset
restores declared defaults, and `dspControls` still produces what `resolveParams`
consumes. That last one is the port's real risk — the UI drifting out of the DSP's
dialect — and it is cheap to check.

**jsdom has no canvas and no Web Audio**, so `test/setup.mjs` stubs both. That
means component tests prove wiring, not rendering. They cannot tell you the
waveform actually drew. For that, run the app and look at it.

DSP coverage:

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

Store coverage: selection survives files arriving, selection shifts correctly when
a file before it is removed, removing the last file returns to no-selection, slices
sort/dedupe/clamp, the 128 cap holds, and markers rescale on a length change without
escaping the new buffer.

Component coverage: empty state, every `PARAMS` control and action button renders,
ratio/splice/transpose/rate readouts format correctly, Reset restores defaults,
slice buttons are safe with no audio loaded, drop-zone highlight toggles, and
`dspControls` maps cleanly onto `resolveParams`.

Not covered: pointer interaction (drag-to-move, alt-click-to-delete), canvas
rendering, transient detection *quality* (inherently subjective), and whether the
M8 hardware actually reads the files. **Put one exported WAV on the SD card and
confirm slices appear before trusting a batch of fifty.**

The old `test/smoke.mjs` headless-Chrome driver is gone; vitest covers its DOM
assertions. What it uniquely bought — proof the page renders — is now a manual
check. `npm start` and look at the panel after any UI change.

## Known gaps

Roughly in the order I'd tackle them:

- **Batch runs on the main thread.** `exportAll()` in `useStretcher.mjs` yields
  with `setTimeout(0)` between files so the UI doesn't freeze outright, but a
  folder of long breaks stutters.
  Moving `processBuffer` into a Web Worker pool is the clear next step — and now
  that `src/dsp/` is a browser-API-free ES module, a worker can `import` it
  directly with no extraction or duplication.
- **No undo on slice edits.** Alt-clicking the wrong marker means redoing it.
- **`intell` correlation search steps 2 samples at a time** for speed. Fine on
  drums, slightly coarse on tonal material.
- **No per-file parameter overrides.** Batch applies one settings snapshot to
  everything. Per-file params would mean a settings object on each queue entry.
- **Only the selected file stays reprocessed.** Every other queue entry's
  `processed` array is whatever it was when last selected, so batch export
  deliberately re-renders all but the current file rather than trusting those
  caches. Making the cache parameter-aware (store the `dspControls` snapshot
  alongside it) would let batch skip that work safely.
- **No preset save/recall.** `PARAMS` now makes this nearly free — `defaults()`
  already describes the whole control surface, so serialising the params object
  is most of the work. There's no persistence layer yet.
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
- **React and Vite are the only frameworks here, and the DSP does not use them.**
  The dependency budget is deliberately small: React, react-dom, and the build and
  test toolchain. No state library, no component library, no CSS framework, no
  utility grab-bags. If a change seems to need a library, it probably needs less
  code instead — that rule survived the port and still applies.
- **Function components and hooks only.** State lives in the reducer in
  `store.mjs` or in `useStretcher`. Do not scatter `useState` through the panel
  components; they take props and render.
- CSS custom properties for all colour and type; the palette is at the top of
  `src/styles.css`. Plain CSS, no modules and no CSS-in-JS — the stylesheet is one
  file describing one physical object. The visual direction is an S1000 front
  panel: putty-grey chassis, recessed backlit LCD in yellow-green, one red accent.
  Canvas drawing can't read CSS variables, so `Waveform.jsx` hardcodes `#1a2108`
  and `#b4c24e` — keep those in sync with `--lcd-ink` and `--lcd` by hand.
- Copy is sentence case, active voice, and names what a control does rather than
  how it's implemented.
