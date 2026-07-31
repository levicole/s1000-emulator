/* ============================================================
   parameter definitions

   The single source of truth for every control in the panel: its
   range, its default, and how its value is formatted for the readout.
   main.mjs used to spread this across the HTML (min/max/value
   attributes), a `fmt` lookup table, a `LIVE` id list, and a
   hardcoded defaults object in btnReset. Four places to edit to add
   one knob, and the reset defaults could silently drift from the
   markup defaults. Now there is one.

   `live: true` means changing it re-runs the DSP (debounced).
   Non-live controls (sensitivity) only feed a button action.
   ============================================================ */

export const PARAMS = {
  mode:      {kind:"select", def:"cyclic", label:"Mode", live:true,
              options:[["cyclic","Cyclic — fixed"],["intell","Intell — adaptive"]]},
  fadecurve: {kind:"select", def:"lin", label:"Curve", live:true,
              options:[["lin","Linear — crunchy"],["pow","Equal power"]]},
  ratio:     {kind:"range", def:2, min:0.25, max:4, step:0.01, label:"Length", live:true,
              fmt:v => Math.round(v*100) + "%"},
  splice:    {kind:"range", def:40, min:4, max:180, step:1, label:"Splice", live:true,
              fmt:v => v + " ms"},
  xfade:     {kind:"range", def:12, min:0, max:50, step:1, label:"Crossfade", live:true,
              fmt:v => v + " %"},
  semi:      {kind:"range", def:0, min:-24, max:24, step:1, label:"Transpose", live:true,
              fmt:v => (v>0?"+":"") + v + " st"},
  bits:      {kind:"range", def:16, min:4, max:16, step:1, label:"Bit depth", live:true,
              fmt:v => String(v)},
  dsr:       {kind:"range", def:44100, min:4000, max:44100, step:100, label:"Rate", live:true,
              fmt:v => (v/1000).toFixed(1) + "k"},
  interp:    {kind:"select", def:"lin", label:"Interp", live:true,
              options:[["lin","Linear"],["none","None — aliased"]]},
  sens:      {kind:"range", def:0.30, min:0.05, max:1, step:0.01, label:"Sensitivity",
              fmt:v => (+v).toFixed(2)},
  sliceN:    {kind:"number", def:16, min:1, max:128, label:"Slices"},
  chans:     {kind:"select", def:"1", label:"Output",
              options:[["1","Mono 16-bit"],["2","Stereo 16-bit"]]},
  wcue:      {kind:"select", def:"1", label:"Cue chunk",
              options:[["1","Write slice markers"],["0","Plain wav, no markers"]]},
};

/* Numeric params arrive from <input> as strings; the DSP wants numbers.
   Selects stay strings because resolveParams compares them to literals. */
const NUMERIC = new Set(["ratio","splice","xfade","semi","bits","dsr","sens","sliceN"]);

export const defaults = () =>
  Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.def]));

export const coerce = (key, value) =>
  NUMERIC.has(key) ? +value : value;

export const format = (key, value) => {
  const p = PARAMS[key];
  return p && p.fmt ? p.fmt(value) : String(value);
};

/* The subset the DSP actually consumes, in the shape resolveParams wants.
   Keeps UI-only params (sens, sliceN, chans, wcue) out of the DSP call so
   changing them never invalidates a processed buffer. */
export const dspControls = p => ({
  ratio:    p.ratio,
  spliceMs: p.splice,
  xfadePct: p.xfade,
  curve:    p.fadecurve,
  mode:     p.mode,
  semi:     p.semi,
  interp:   p.interp,
  bits:     p.bits,
  dsr:      p.dsr,
});

/* Only these invalidate the processed audio. Used to skip needless
   reprocessing when a UI-only control changes. */
export const DSP_KEYS = ["ratio","splice","xfade","fadecurve","mode","semi","interp","bits","dsr"];
