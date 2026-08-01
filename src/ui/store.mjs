import { clamp } from "../dsp/util.mjs";
import { MAX_SLICES } from "../dsp/transients.mjs";

/* ============================================================
   store — the reducer behind useStretcher()

   Pure: no React, no DOM, no Web Audio. Every state transition the
   UI can cause is a case here, which is what makes them testable in
   Node without rendering anything.

   Files hold the decoded AudioBuffer and their own slice list. The
   processed channels are cached per file and invalidated by the
   hook when a DSP parameter changes.
   ============================================================ */

export const initialState = {
  files: [],   // {name, buf, slices:[frames]|null, edited, lastLen, processed, rate}
  cur: -1,
  log: "",
};

export const currentFile = s => s.files[s.cur] || null;

/* INVARIANT 4: slice count caps at 128. Also dedupes and sorts, so
   callers can append freely without checking. */
function normaliseSlices(arr, len){
  return [...new Set(arr.map(v => clamp(Math.round(v), 0, Math.max(0, len - 1))))]
    .sort((a, b) => a - b)
    .slice(0, MAX_SLICES);
}

/* INVARIANT 2: slices index PROCESSED-sample space. When a parameter
   change alters the output length, existing markers rescale by the
   length ratio or exported cue points drift. */
function rescaleSlices(slices, oldLen, newLen){
  if (!slices || !oldLen || oldLen === newLen) return slices;
  const k = newLen / oldLen;
  return slices.map(v => Math.min(newLen - 1, Math.round(v * k)));
}

const replaceFile = (s, i, patch) => ({
  ...s,
  files: s.files.map((f, n) => (n === i ? {...f, ...patch} : f)),
});

export function reducer(s, a){
  switch (a.type){

    case "addFiles": {
      const files = [...s.files, ...a.files];
      return {...s, files, cur: s.cur < 0 && files.length ? s.files.length : s.cur};
    }

    case "removeFile": {
      const files = s.files.filter((_, i) => i !== a.index);
      let cur = s.cur;
      if (a.index < cur) cur--;
      else if (a.index === cur) cur = Math.min(cur, files.length - 1);
      return {...s, files, cur: files.length ? Math.max(0, cur) : -1};
    }

    case "select":
      return {...s, cur: a.index};

    /* Processed audio landed. Rescale this file's markers into the new
       length, then remember it for the next rescale. */
    case "processed": {
      const f = s.files[a.index];
      if (!f) return s;
      const newLen = a.channels[0].length;
      const slices = rescaleSlices(f.slices, f.lastLen, newLen);
      return replaceFile(s, a.index, {
        processed: a.channels,
        rate: a.rate,
        lastLen: newLen,
        slices: slices && normaliseSlices(slices, newLen),
      });
    }

    case "setSlices": {
      const f = currentFile(s);
      if (!f) return s;
      const len = f.processed ? f.processed[0].length : 0;
      return replaceFile(s, s.cur, {
        slices: normaliseSlices(a.slices, len),
        edited: true,
      });
    }

    case "log":
      return {...s, log: a.message};

    default:
      return s;
  }
}

/* Even division / batch fallback: unedited files inherit the panel count. */
export function evenSlices(count, len){
  const n = clamp(count | 0, 1, MAX_SLICES);
  return Array.from({length: n}, (_, i) => Math.floor(i * len / n));
}
