import { S, $ } from "./state.mjs";
import { currentSlices } from "./slices.mjs";

/* ============================================================
   waveform display

   Canvas can't read CSS custom properties, so the two LCD colours
   are hardcoded here. Keep them in sync with --lcd-ink and --lcd
   in index.html by hand.
   ============================================================ */
const INK = "#1a2108", LCD = "#b4c24e";

export const cv = () => $("wave");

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

export function draw(){
  const c = cv();
  const g2 = c.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  c.width = w * dpr; c.height = h * dpr;
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, w, h);

  if (!S.processed){
    g2.fillStyle = "rgba(26,33,8,.4)";
    g2.font = '12px "DM Mono", monospace';
    g2.fillText("— no sample —", 12, h/2);
    return;
  }

  const ch = S.processed[0];
  const cols = Math.max(1, Math.floor(w));
  if (!S.peaks || S.peaks.length !== cols*2) S.peaks = buildPeaks(ch, cols);
  const mid = h/2, amp = h/2 - 8;

  // centre line
  g2.strokeStyle = "rgba(26,33,8,.28)";
  g2.beginPath(); g2.moveTo(0, mid); g2.lineTo(w, mid); g2.stroke();

  // waveform, quantised to a 2px grid so it reads as a hardware display
  g2.fillStyle = INK;
  const q = v => Math.round(v/2)*2;
  for (let x = 0; x < cols; x++){
    const mn = S.peaks[x*2], mx = S.peaks[x*2+1];
    const y0 = q(mid - mx*amp), y1 = q(mid - mn*amp);
    g2.fillRect(x, y0, 1, Math.max(2, y1 - y0));
  }

  // slice markers
  const sl = currentSlices();
  if (sl){
    g2.font = '9px "DM Mono", monospace';
    sl.forEach((pos, i) => {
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
}
