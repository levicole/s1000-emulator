import { clamp } from "./util.mjs";

/* ============================================================
   DSP — Akai-style cyclic timestretch

   Plain overlap-add. Grains of `splice` length are read from the
   input at a hop of hopOut/ratio and written at a hop of hopOut,
   crossfading over the overlap. Nothing aligns the grains to the
   waveform period, which is the entire source of the character.

   Do not add windowing, pitch-synchronous splices, or spectral
   processing here. Smoothness belongs in the intell branch only.
   ============================================================ */
export function stretch(input, ratio, spliceLen, xfadeLen, curve, intell, searchLen){
  if (Math.abs(ratio - 1) < 1e-4) return input.slice();

  const outLen = Math.max(1, Math.round(input.length * ratio));
  const out    = new Float32Array(outLen);
  const splice = Math.max(8, Math.floor(spliceLen));
  const xf     = clamp(Math.floor(xfadeLen), 0, Math.floor(splice/2) - 1);
  const hopOut = splice - xf;
  const hopIn  = hopOut / ratio;

  // Precompute the fade ramps once.
  const fin = new Float32Array(xf), fout = new Float32Array(xf);
  for (let i = 0; i < xf; i++){
    const t = i / xf;
    if (curve === "pow"){ fin[i] = Math.sin(t*Math.PI/2); fout[i] = Math.cos(t*Math.PI/2); }
    else                { fin[i] = t;                      fout[i] = 1 - t; }
  }

  let g = 0;
  for(;;){
    const outPos = Math.round(g * hopOut);
    if (outPos >= outLen) break;
    let inPos = Math.round(g * hopIn);
    if (inPos >= input.length) break;

    // INTELL: nudge the read position to whichever offset best matches
    // what is already sitting in the output. This is WSOLA, and it is
    // what stops the shimmer — which is why it is a separate mode.
    if (intell && g > 0 && xf > 2 && searchLen > 0){
      let bestOff = 0, bestScore = -Infinity;
      const lo = Math.max(-searchLen, -inPos);
      const hi = Math.min(searchLen, input.length - inPos - xf - 1);
      for (let d = lo; d <= hi; d += 2){
        let dot = 0, energy = 1e-9;
        for (let i = 0; i < xf; i += 2){
          const a = input[inPos + d + i], b = out[outPos + i] || 0;
          dot += a * b; energy += a * a;
        }
        const score = dot / Math.sqrt(energy);
        if (score > bestScore){ bestScore = score; bestOff = d; }
      }
      inPos += bestOff;
    }

    const n = Math.min(splice, outLen - outPos, input.length - inPos);
    for (let i = 0; i < n; i++){
      let gain = 1;
      if (g > 0 && i < xf)             gain = fin[i];
      else if (xf && i >= splice - xf) gain = fout[i - (splice - xf)];
      out[outPos + i] += input[inPos + i] * gain;
    }
    g++;
  }
  return out;
}

/* Pitch / speed by resampling. rate > 1 = faster, shorter, higher. */
export function resample(input, rate, interp){
  if (Math.abs(rate - 1) < 1e-6) return input.slice();
  const outLen = Math.max(1, Math.floor(input.length / rate));
  const out = new Float32Array(outLen);
  if (interp === "none"){
    for (let i = 0; i < outLen; i++) out[i] = input[Math.floor(i * rate)] || 0;
  } else {
    for (let i = 0; i < outLen; i++){
      const p = i * rate, i0 = Math.floor(p), f = p - i0;
      const a = input[i0] || 0, b = input[i0 + 1] !== undefined ? input[i0 + 1] : a;
      out[i] = a + (b - a) * f;
    }
  }
  return out;
}

/* Bit reduction + sample-and-hold rate reduction. */
export function crunch(input, bits, dsr, sr){
  const out = new Float32Array(input.length);
  const doBits = bits < 16, doRate = dsr < sr - 1;
  const levels = Math.pow(2, bits - 1);
  const step = doRate ? sr / dsr : 1;
  let held = 0, nextAt = 0;
  for (let i = 0; i < input.length; i++){
    let v = input[i];
    if (doRate){
      if (i >= nextAt){ held = v; nextAt += step; }
      v = held;
    }
    if (doBits) v = Math.round(v * levels) / levels;
    out[i] = clamp(v, -1, 1);
  }
  return out;
}

/* Full chain for one channel. Order matters: crunch is last so bit
   reduction quantises the final signal rather than getting smoothed
   by later interpolation. */
export function processChannel(data, p, sr){
  let x = stretch(data, p.ratio, p.splice, p.xfade, p.curve, p.intell, p.search);
  if (p.rate !== 1) x = resample(x, p.rate, p.interp);
  if (p.bits < 16 || p.dsr < sr - 1) x = crunch(x, p.bits, p.dsr, sr);
  return x;
}

/* Turn UI-facing control values into DSP params. Pure — the caller
   reads the DOM (or a config object, or a request body) and passes
   plain values in. */
export function resolveParams(v, sr){
  const spliceLen = Math.round(v.spliceMs / 1000 * sr);
  return {
    ratio:  v.ratio,
    splice: spliceLen,
    xfade:  Math.round(spliceLen * (v.xfadePct / 100)),
    curve:  v.curve,
    intell: v.mode === "intell",
    search: Math.round(spliceLen * 0.5),
    rate:   Math.pow(2, v.semi / 12),
    interp: v.interp,
    bits:   v.bits,
    dsr:    v.dsr,
  };
}

/* Process every channel of a decoded buffer. `buf` needs only
   numberOfChannels / sampleRate / getChannelData — an AudioBuffer
   satisfies it, and so does a plain object in tests. */
export function processBuffer(buf, controls){
  const p = resolveParams(controls, buf.sampleRate);
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++)
    chans.push(processChannel(buf.getChannelData(c), p, buf.sampleRate));
  return chans;
}
