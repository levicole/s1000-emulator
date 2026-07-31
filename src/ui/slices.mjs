import { S } from "./state.mjs";
import { clamp } from "../dsp/util.mjs";
import { MAX_SLICES } from "../dsp/transients.mjs";

/* ============================================================
   slices

   Slice positions live in PROCESSED-sample space, not source space.
   They index the output of the DSP chain; reprocess() rescales them
   by the length ratio when parameters change. Any new processing
   stage that changes length must keep that rescale holding, or
   exported cue points drift.
   ============================================================ */

/* Subscribers are notified after any slice mutation. Keeps this module
   free of a direct dependency on the renderer (waveform.mjs imports
   currentSlices, so importing draw() here would be circular). */
const listeners = new Set();
export const onSlicesChanged = fn => listeners.add(fn);

export function currentSlices(){
  const f = S.files[S.cur];
  return f ? f.slices : null;
}

export function setSlices(arr){
  const f = S.files[S.cur];
  if (!f) return;
  const n = S.processed ? S.processed[0].length : 0;
  f.slices = [...new Set(arr.map(v => clamp(Math.round(v), 0, Math.max(0, n-1))))]
             .sort((a,b) => a-b).slice(0, MAX_SLICES);
  f.edited = true;
  listeners.forEach(fn => fn());
}

/* Even division / batch fallback: unedited files inherit the panel count. */
export function evenSlices(count, len){
  const n = clamp(count|0, 1, MAX_SLICES);
  return Array.from({length:n}, (_, i) => Math.floor(i * len / n));
}
