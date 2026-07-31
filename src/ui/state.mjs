/* ============================================================
   state
   ============================================================ */
export const S = {
  files: [],        // {name, buf:AudioBuffer, slices:[frames]|null, edited:bool, lastLen}
  cur: -1,
  processed: null,  // Float32Array[] channels of current file, post-DSP
  procRate: 44100,
  peaks: null,      // cached min/max per pixel column
  node: null,
};

let ctx = null;
export const AC = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

export const $ = id => document.getElementById(id);
