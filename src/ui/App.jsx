import { useEffect } from "react";
import { useStretcher } from "./useStretcher.mjs";
import { detectTransients } from "../dsp/transients.mjs";
import { evenSlices } from "./store.mjs";
import { Control } from "./Controls.jsx";
import Waveform from "./Waveform.jsx";
import Queue from "./Queue.jsx";
import { format } from "./params.mjs";

const NO_SLICES = [];

export default function App(){
  const s = useStretcher();
  const { file, meta, params, setParam } = s;
  const channels = file && file.processed;
  /* A literal [] fallback would be a new array every render and would defeat
     Waveform's memo, repainting the canvas on every keystroke. */
  const slices = (file && file.slices) || NO_SLICES;

  /* Dropping a file anywhere outside the drop zone would otherwise make
     the browser navigate to it. */
  useEffect(() => {
    const stopIt = e => e.preventDefault();
    window.addEventListener("dragover", stopIt);
    window.addEventListener("drop", stopIt);
    return () => {
      window.removeEventListener("dragover", stopIt);
      window.removeEventListener("drop", stopIt);
    };
  }, []);

  const divide = () => channels && s.setSlices(evenSlices(params.sliceN, channels[0].length));
  const transients = () =>
    channels && s.setSlices(detectTransients(channels[0], file.rate, params.sens));

  const footer = meta
    ? `${params.mode === "intell" ? "INTELL" : "CYCLIC"} · ` +
      `${Math.round(params.ratio*100)}% · splice ${params.splice}ms · ` +
      `xfade ${params.xfade}% · ${params.semi > 0 ? "+" : ""}${params.semi}st`
    : "Drop breaks below to begin";

  return (
    <div className="wrap">
      <header>
        <div>
          <h1>S1000 <span className="mk">/</span> break stretcher</h1>
          <div className="sub">cyclic timestretch &middot; slice editor &middot; m8 cue export</div>
        </div>
        <div className="sub" id="hdrstat">
          {meta
            ? `${meta.channels}ch · ${(meta.rate/1000).toFixed(1)}k · ${meta.frames} frames`
            : "no sample loaded"}
        </div>
      </header>

      {/* ============ display, full width ============ */}
      <div className="panel">
        <p className="legend">Display</p>
        <div className="lcd">
          <div className="lcd-bar">
            <span>SMP <b id="lcdname">{file ? file.name.slice(0,22).toUpperCase() : "—"}</b></span>
            <span>LEN <b id="lcdlen">{meta ? meta.seconds.toFixed(2) + "S" : "—"}</b></span>
            <span>SLICES <b id="lcdslices">{String(slices.length).padStart(2,"0")}</b></span>
          </div>
          <Waveform channels={channels} slices={slices} onSlices={s.setSlices} />
          <div className="lcd-foot" id="lcdfoot">{footer}</div>
        </div>

        <div className="slicebar">
          <span className="cap">Slices</span>
          <div className="grp">
            <Control id="sliceN" value={params.sliceN} onChange={setParam} />
            <button id="btnEven" onClick={divide}>Divide</button>
            <button id="btnTrans" onClick={transients}>Transients</button>
            <button id="btnClearSl" onClick={() => s.setSlices([])}>Clear</button>
          </div>
          <div className="grp">
            <label className="cap" htmlFor="sens">Sensitivity</label>
            <input type="range" id="sens" min="0.05" max="1" step="0.01"
                   value={params.sens} onChange={e => setParam("sens", e.target.value)} />
            <span className="val" data-testid="sensV">{format("sens", params.sens)}</span>
          </div>
        </div>

        <p className="note">
          Click the display to add a slice, drag a marker to move it, click a marker
          with <kbd>alt</kbd> to delete. Slices are placed on the <em>processed</em>
          audio, so they stay put when you export.
        </p>
      </div>

      <div className="cols">
        {/* ============ left: processing ============ */}
        <div>
          <div className="panel">
            <p className="legend">Timestretch</p>
            <div className="pgrid">
              <Control id="mode"      value={params.mode}      onChange={setParam} />
              <Control id="fadecurve" value={params.fadecurve} onChange={setParam} />
              <Control id="ratio"     value={params.ratio}     onChange={setParam} />
              <Control id="splice"    value={params.splice}    onChange={setParam} />
              <Control id="xfade"     value={params.xfade}     onChange={setParam} />
              <Control id="semi"      value={params.semi}      onChange={setParam} />
            </div>

            <hr className="sep" />
            <p className="legend">Crunch</p>
            <div className="pgrid">
              <Control id="bits"   value={params.bits}   onChange={setParam} />
              <Control id="dsr"    value={params.dsr}    onChange={setParam} />
              <Control id="interp" value={params.interp} onChange={setParam} />
            </div>

            <hr className="sep" />
            <div className="btns">
              <button id="btnPlay" onClick={s.play}>Play</button>
              <button id="btnStop" onClick={s.stop}>Stop</button>
              <button id="btnReset" onClick={s.reset}>Reset</button>
            </div>
          </div>
        </div>

        {/* ============ right: batch ============ */}
        <div>
          <div className="panel">
            <p className="legend">Batch</p>
            <Queue
              files={s.files} cur={s.cur}
              onAdd={s.addFiles} onSelect={s.select} onRemove={s.removeFile}
            />
            <hr className="sep" />
            <Control id="chans" value={params.chans} onChange={setParam} />
            <Control id="wcue"  value={params.wcue}  onChange={setParam} />
            <div className="btns">
              <button id="btnOne" onClick={s.exportOne}>Export this one</button>
              <button id="btnAll" className="hot" disabled={s.busy} onClick={s.exportAll}>
                Process all &rarr; zip
              </button>
            </div>
            <div id="log">{s.log}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
