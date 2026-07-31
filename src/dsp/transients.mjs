/* ============================================================
   transient detection — RMS flux with a minimum gap
   ============================================================ */
export function detectTransients(ch, sr, sens){
  const W = 256, n = Math.floor(ch.length / W);
  if (n < 4) return [];
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++){
    let s = 0;
    for (let j = 0; j < W; j++){ const v = ch[i*W+j]; s += v*v; }
    rms[i] = Math.sqrt(s / W);
  }
  const flux = new Float32Array(n);
  let mean = 0;
  for (let i = 1; i < n; i++){ flux[i] = Math.max(0, rms[i] - rms[i-1]); mean += flux[i]; }
  mean /= (n - 1) || 1;
  let peak = 0;
  for (let i = 0; i < n; i++) if (flux[i] > peak) peak = flux[i];
  const thresh = mean + (peak - mean) * sens;

  const minGap = Math.max(1, Math.floor(0.030 * sr / W)); // 30 ms
  const out = [];
  let last = -1e9;
  for (let i = 1; i < n - 1; i++){
    if (flux[i] > thresh && flux[i] >= flux[i-1] && flux[i] > flux[i+1] && i - last >= minGap){
      out.push(i * W); last = i;
    }
  }
  if (!out.length || out[0] > minGap * W) out.unshift(0);
  return out.slice(0, MAX_SLICES);
}

/* The M8 caps slice reads around here; setSlices() truncates to match. */
export const MAX_SLICES = 128;
