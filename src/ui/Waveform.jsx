import { memo, useRef, useEffect, useCallback } from "react";
import { clamp } from "../dsp/util.mjs";

/* ============================================================
   waveform display

   Canvas drawing stays imperative on purpose — this repaints on every
   slider drag and React has nothing useful to add to a fillRect loop.
   The component owns the peak cache and the pointer math; everything
   above it just passes slices down and gets edits back.

   Canvas can't read CSS custom properties, so the two LCD colours are
   hardcoded. Keep them in sync with --lcd-ink and --lcd in styles.css
   by hand.
   ============================================================ */
const INK = "#1a2108", LCD = "#b4c24e";

export function buildPeaks(ch, cols){
  const p = new Float32Array(cols * 2);
  const per = ch.length / cols;
  for (let x = 0; x < cols; x++){
    const a = Math.floor(x * per), b = Math.min(ch.length, Math.floor((x+1) * per));
    let mn = 1, mx = -1;
    for (let i = a; i < b; i++){ const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (a >= b){ mn = mx = 0; }
    p[x*2] = mn; p[x*2+1] = mx;
  }
  return p;
}

function Waveform({ channels, slices, onSlices }){
  const ref = useRef(null);
  const peaks = useRef(null);
  const drag = useRef(-1);

  const ch = channels ? channels[0] : null;

  // peaks are a pure function of the audio, so drop the cache when it changes
  useEffect(() => { peaks.current = null; }, [ch]);

  const draw = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const g2 = c.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    c.width = w * dpr; c.height = h * dpr;
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, w, h);

    if (!ch){
      g2.fillStyle = "rgba(26,33,8,.4)";
      g2.font = '12px "DM Mono", monospace';
      g2.fillText("— no sample —", 12, h/2);
      return;
    }

    const cols = Math.max(1, Math.floor(w));
    if (!peaks.current || peaks.current.length !== cols*2) peaks.current = buildPeaks(ch, cols);
    const mid = h/2, amp = h/2 - 8;

    g2.strokeStyle = "rgba(26,33,8,.28)";
    g2.beginPath(); g2.moveTo(0, mid); g2.lineTo(w, mid); g2.stroke();

    // waveform, quantised to a 2px grid so it reads as a hardware display
    g2.fillStyle = INK;
    const q = v => Math.round(v/2)*2;
    for (let x = 0; x < cols; x++){
      const mn = peaks.current[x*2], mx = peaks.current[x*2+1];
      const y0 = q(mid - mx*amp), y1 = q(mid - mn*amp);
      g2.fillRect(x, y0, 1, Math.max(2, y1 - y0));
    }

    if (slices){
      g2.font = '9px "DM Mono", monospace';
      slices.forEach((pos, i) => {
        const x = Math.round(pos / ch.length * w) + 0.5;
        g2.strokeStyle = "rgba(26,33,8,.85)";
        g2.setLineDash([3,3]); g2.beginPath();
        g2.moveTo(x, 0); g2.lineTo(x, h); g2.stroke(); g2.setLineDash([]);
        g2.fillStyle = INK;
        g2.fillRect(x - 0.5, 0, 15, 11);
        g2.fillStyle = LCD;
        g2.fillText(String(i+1).padStart(2,"0"), x + 2, 8);
      });
    }
  }, [ch, slices]);

  useEffect(() => { draw(); }, [draw]);

  useEffect(() => {
    const onResize = () => { peaks.current = null; draw(); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [draw]);

  const xToFrame = e => {
    const r = ref.current.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width, 0, 1);
    return Math.floor(x * ch.length);
  };

  const hitMarker = e => {
    if (!slices || !slices.length) return -1;
    const r = ref.current.getBoundingClientRect();
    for (let i = 0; i < slices.length; i++){
      const mx = r.left + slices[i]/ch.length * r.width;
      if (Math.abs(e.clientX - mx) < 6) return i;
    }
    return -1;
  };

  const onPointerDown = e => {
    if (!ch) return;
    const hit = hitMarker(e);
    if (hit >= 0){
      if (e.altKey){
        const sl = slices.slice(); sl.splice(hit, 1); onSlices(sl);
      } else {
        drag.current = hit;
        ref.current.setPointerCapture(e.pointerId);
      }
    } else {
      onSlices([...(slices || []), xToFrame(e)]);
    }
  };

  const onPointerMove = e => {
    if (drag.current < 0 || !ch) return;
    const frame = xToFrame(e);
    const sl = (slices || []).slice();
    sl[drag.current] = frame;
    onSlices(sl);
    // the store re-sorts, so follow the marker to its new index
    drag.current = [...new Set(sl)].sort((a,b) => a-b)
      .indexOf(clamp(frame, 0, ch.length - 1));
  };

  const endDrag = () => { drag.current = -1; };

  return (
    <canvas
      id="wave"
      data-testid="wave"
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    />
  );
}

/* Memoised on identity of channels/slices/onSlices. The panel re-renders on
   every keystroke, but the audio only changes when the debounced reprocess
   lands — without this the canvas repaints on each input event for nothing.
   `slices` comes straight from the store and keeps its identity between
   unrelated renders, so reference equality is the correct test here. */
export default memo(Waveform);
