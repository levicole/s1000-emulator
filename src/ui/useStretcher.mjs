import { useReducer, useState, useRef, useEffect, useCallback, useMemo } from "react";
import { processBuffer } from "../dsp/stretch.mjs";
import { encodeWav } from "../wav.mjs";
import { makeZip } from "../zip.mjs";
import { reducer, initialState, currentFile, evenSlices } from "./store.mjs";
import { defaults, coerce, dspControls, DSP_KEYS } from "./params.mjs";

/* One AudioContext for the app: used for decodeAudioData and preview
   playback only, never for processing. Created lazily because browsers
   refuse construction before a user gesture. */
let ctx = null;
const AC = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

const DEBOUNCE_MS = 90;

export function useStretcher(){
  const [state, dispatch] = useReducer(reducer, initialState);
  const [params, setParams] = useState(defaults);
  const [busy, setBusy] = useState(false);
  const node = useRef(null);
  const timer = useRef(null);

  const file = currentFile(state);

  const setParam = useCallback((key, value) => {
    setParams(p => ({...p, [key]: coerce(key, value)}));
  }, []);

  const reset = useCallback(() => setParams(defaults()), []);

  const log = useCallback(m => dispatch({type:"log", message:m}), []);

  /* Reprocess whenever the selected file or any DSP parameter changes.
     Debounced so dragging a slider does not queue a stretch per pixel.
     UI-only params (sens, sliceN, chans, wcue) are excluded from the
     dependency key, so touching them never reprocesses. */
  const dspKey = DSP_KEYS.map(k => params[k]).join("|");

  useEffect(() => {
    if (!file || !file.buf) return;
    const index = state.cur;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const channels = processBuffer(file.buf, dspControls(params));
      dispatch({type:"processed", index, channels, rate: file.buf.sampleRate});
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.cur, file && file.buf, dspKey]);

  /* ---- files ---- */
  const addFiles = useCallback(async list => {
    const ac = AC();
    const decoded = [];
    for (const f of list){
      if (!/\.(wav|aif|aiff|mp3|flac|ogg|m4a)$/i.test(f.name) && !f.type.startsWith("audio")) continue;
      try {
        const buf = await ac.decodeAudioData(await f.arrayBuffer());
        decoded.push({
          name: f.name.replace(/\.[^.]+$/, ""),
          buf, slices: null, edited: false,
          lastLen: 0, processed: null, rate: buf.sampleRate,
        });
      } catch { log(`skipped ${f.name} — could not decode`); }
    }
    if (decoded.length) dispatch({type:"addFiles", files: decoded});
  }, [log]);

  const removeFile = useCallback(i => dispatch({type:"removeFile", index:i}), []);
  const select     = useCallback(i => dispatch({type:"select", index:i}), []);
  const setSlices  = useCallback(s => dispatch({type:"setSlices", slices:s}), []);

  /* ---- preview ---- */
  const stop = useCallback(() => {
    if (node.current){ try { node.current.stop(); } catch {} node.current = null; }
  }, []);

  const play = useCallback(() => {
    if (!file || !file.processed) return;
    stop();
    const ac = AC();
    const b = ac.createBuffer(file.processed.length, file.processed[0].length, file.rate);
    file.processed.forEach((c, i) => b.copyToChannel(c, i));
    const n = ac.createBufferSource();
    n.buffer = b; n.connect(ac.destination); n.start();
    node.current = n;
  }, [file, stop]);

  useEffect(() => stop, [stop]);

  /* ---- export ---- */
  const slicesFor = useCallback((f, chans) => {
    if (params.wcue === "0") return null;
    if (f.slices && f.slices.length) return f.slices;
    return evenSlices(params.sliceN, chans[0].length);
  }, [params.wcue, params.sliceN]);

  const download = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const exportOne = useCallback(() => {
    if (!file || !file.processed) return;
    const wav = encodeWav(file.processed, file.rate, +params.chans, slicesFor(file, file.processed));
    download(new Blob([wav], {type:"audio/wav"}), file.name + "_str.wav");
    log(`exported ${file.name}_str.wav`);
  }, [file, params.chans, slicesFor, log]);

  const exportAll = useCallback(async () => {
    if (!state.files.length) return;
    setBusy(true);
    const entries = [];
    const c = dspControls(params);
    for (let i = 0; i < state.files.length; i++){
      const f = state.files[i];
      log(`processing ${i+1}/${state.files.length} — ${f.name}`);
      await new Promise(r => setTimeout(r));      // let the UI breathe
      /* Only the selected file is kept reprocessed as parameters change, so
         its cache is the only one guaranteed current. Any other file's
         `processed` may predate the present settings — reuse it and the zip
         silently mixes old and new renders. */
      const chans = i === state.cur && f.processed ? f.processed : processBuffer(f.buf, c);
      entries.push({
        name: `${f.name}_str.wav`,
        data: encodeWav(chans, f.buf.sampleRate, +params.chans, slicesFor(f, chans)),
      });
    }
    download(makeZip(entries), "stretched.zip");
    log(`done — ${entries.length} files written to stretched.zip`);
    setBusy(false);
  }, [state.files, state.cur, params, slicesFor, log]);

  const meta = useMemo(() => {
    if (!file || !file.processed) return null;
    return {
      seconds: file.processed[0].length / file.rate,
      channels: file.processed.length,
      frames: file.processed[0].length,
      rate: file.rate,
    };
  }, [file]);

  return {
    files: state.files, cur: state.cur, file, meta, log: state.log, busy,
    params, setParam, reset,
    addFiles, removeFile, select, setSlices,
    play, stop, exportOne, exportAll,
  };
}
