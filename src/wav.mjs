import { clamp } from "./dsp/util.mjs";

/* ============================================================
   WAV writer — M8-safe layout: fmt, cue, data. Nothing else,
   nothing after data.

   The M8's parser is stricter than the RIFF spec. Do not add adtl
   labels, smpl loop chunks, or LIST/INFO metadata "while you're in
   there" — chunk order and the cue size field are load-bearing.
   ============================================================ */
export function encodeWav(chans, sr, outChannels, cues){
  const src = outChannels === 1 && chans.length > 1
    ? mixdown(chans)
    : chans.slice(0, outChannels);
  while (src.length < outChannels) src.push(src[0]);

  const frames = src[0].length;
  const nCh    = src.length;
  const dataBytes = frames * nCh * 2;
  const useCue = cues && cues.length;
  const cueBytes = useCue ? 8 + 4 + 24 * cues.length : 0;

  // RIFF size = 4 ("WAVE") + fmt(8+16) + cue + data(8+payload)
  const riffSize = 4 + 24 + cueBytes + 8 + dataBytes;
  const ab = new ArrayBuffer(8 + riffSize);
  const dv = new DataView(ab);
  let o = 0;
  const str = s => { for (let i = 0; i < s.length; i++) dv.setUint8(o++, s.charCodeAt(i)); };
  const u32 = v => { dv.setUint32(o, v, true); o += 4; };
  const u16 = v => { dv.setUint16(o, v, true); o += 2; };

  str("RIFF"); u32(riffSize); str("WAVE");

  str("fmt "); u32(16);
  u16(1); u16(nCh); u32(sr);
  u32(sr * nCh * 2); u16(nCh * 2); u16(16);

  if (useCue){
    str("cue ");
    u32(4 + 24 * cues.length);   // size field: 8 less than total chunk bytes
    u32(cues.length);
    cues.forEach((pos, i) => {
      u32(i + 1);        // dwName — unique id
      u32(pos);          // dwPosition
      str("data");       // fccChunk
      u32(0);            // dwChunkStart
      u32(0);            // dwBlockStart
      u32(pos);          // dwSampleOffset — frame index
    });
  }

  str("data"); u32(dataBytes);
  for (let i = 0; i < frames; i++){
    for (let c = 0; c < nCh; c++){
      const v = clamp(src[c][i], -1, 1);
      dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
    }
  }
  return new Uint8Array(ab);
}

export function mixdown(chans){
  const n = chans[0].length, out = new Float32Array(n);
  for (let i = 0; i < n; i++){
    let s = 0;
    for (let c = 0; c < chans.length; c++) s += chans[c][i];
    out[i] = s / chans.length;
  }
  return [out];
}
