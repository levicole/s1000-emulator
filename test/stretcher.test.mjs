import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const EXT  = path.join(HERE, ".tmp-extracted.mjs");

const html = fs.readFileSync(path.join(ROOT, "stretcher.html"), "utf8");

// Pull top-level functions/consts out of the real file so this tests shipped code.
function grab(sig) {
  const i = html.indexOf(sig);
  if (i < 0) throw new Error("not found: " + sig);
  // scan to the closing brace at column 0
  const end = html.indexOf("\n}", i);
  return html.slice(i, end + 2);
}

const src = [
  "const clamp = (v,a,b) => v < a ? a : v > b ? b : v;",
  grab("function stretch("),
  grab("function resample("),
  grab("function crunch("),
  grab("function mixdown("),
  grab("function encodeWav("),
  grab("function detectTransients("),
  html.slice(html.indexOf("const CRCT ="), html.indexOf("/* ===", html.indexOf("const CRCT ="))),
  "export {stretch, resample, crunch, encodeWav, mixdown, crc32, makeZip, detectTransients};",
].join("\n");

fs.writeFileSync(EXT, src);
const M = await import(new URL("file://" + EXT).href);

let fails = 0;
const ok = (cond, msg) => {
  console.log((cond ? "  PASS  " : "  FAIL  ") + msg);
  if (!cond) fails++;
};

// ---------------------------------------------------------------
console.log("\n=== stretch ===");
const SR = 44100;
const sine = new Float32Array(SR); // 1s @ 220Hz
for (let i = 0; i < SR; i++) sine[i] = Math.sin(2 * Math.PI * 220 * i / SR) * 0.7;

for (const ratio of [0.5, 1.0, 2.0, 3.5]) {
  const out = M.stretch(sine, ratio, 1764, 200, "lin", false, 0);
  const want = Math.round(SR * ratio);
  ok(Math.abs(out.length - want) <= 1, `ratio ${ratio}: length ${out.length} (want ${want})`);
  let bad = 0, peak = 0;
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) bad++;
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  ok(bad === 0, `ratio ${ratio}: no NaN/Inf`);
  ok(peak > 0.5 && peak < 1.2, `ratio ${ratio}: peak ${peak.toFixed(3)} — no cancellation, no runaway`);
}

// The crossfade must sum to unity. On DC input, output should stay flat at 1.0
// everywhere except the very start/end. This is the test that catches an
// inverted fade, which would show up as periodic dips.
const dc = new Float32Array(SR).fill(1.0);
const dcOut = M.stretch(dc, 2.0, 1764, 300, "lin", false, 0);
let minMid = Infinity, maxMid = -Infinity;
for (let i = 2000; i < dcOut.length - 2000; i++) {
  if (dcOut[i] < minMid) minMid = dcOut[i];
  if (dcOut[i] > maxMid) maxMid = dcOut[i];
}
ok(minMid > 0.97 && maxMid < 1.03,
   `DC through crossfade stays flat: ${minMid.toFixed(4)} .. ${maxMid.toFixed(4)} (want ~1.0)`);

const eq = M.stretch(dc, 2.0, 1764, 300, "pow", false, 0);
let mn2 = Infinity;
for (let i = 2000; i < eq.length - 2000; i++) if (eq[i] < mn2) mn2 = eq[i];
ok(mn2 > 0.99, `equal-power curve on DC: min ${mn2.toFixed(4)} (bulges, never dips)`);

const intell = M.stretch(sine, 2.0, 1764, 200, "lin", true, 880);
ok(intell.length === dcOut.length, `intell mode returns same length as cyclic`);

// ---------------------------------------------------------------
console.log("\n=== resample / crunch ===");
const half = M.resample(sine, 2.0, "lin");
ok(half.length === Math.floor(SR / 2), `+12st halves length: ${half.length}`);
const dbl = M.resample(sine, 0.5, "lin");
ok(dbl.length === SR * 2, `-12st doubles length: ${dbl.length}`);
const cr = M.crunch(sine, 8, 22050, SR);
const lv = new Set(Array.from(cr.slice(0, 5000), v => Math.round(v * 128)));
ok(lv.size <= 256, `8-bit crunch quantises to <=256 levels (got ${lv.size})`);

// ---------------------------------------------------------------
console.log("\n=== wav encode: strict M8 parse ===");
const chans = [sine.slice(0, 10000)];
const cues = [0, 2500, 5000, 7500];
const wav = M.encodeWav(chans, SR, 1, cues);
const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
const tag = o => String.fromCharCode(wav[o], wav[o+1], wav[o+2], wav[o+3]);

ok(tag(0) === "RIFF" && tag(8) === "WAVE", "RIFF/WAVE header");
ok(dv.getUint32(4, true) === wav.length - 8,
   `RIFF size ${dv.getUint32(4,true)} == filesize-8 (${wav.length - 8})`);

// Walk chunks the way a strict sequential parser would.
let o = 12, order = [], dataSeen = false, afterData = 0;
while (o + 8 <= wav.length) {
  const id = tag(o), sz = dv.getUint32(o + 4, true);
  order.push(id);
  if (dataSeen) afterData++;
  if (id === "data") dataSeen = true;
  if (id === "cue ") {
    const n = dv.getUint32(o + 8, true);
    ok(n === cues.length, `cue chunk declares ${n} points`);
    ok(sz === 4 + 24 * n, `cue size field ${sz} == 4 + 24n (chunk total minus 8)`);
    let good = true;
    for (let i = 0; i < n; i++) {
      const b = o + 12 + i * 24;
      if (dv.getUint32(b, true) !== i + 1) good = false;            // dwName
      if (tag(b + 8) !== "data") good = false;                      // fccChunk
      if (dv.getUint32(b + 12, true) !== 0) good = false;           // dwChunkStart
      if (dv.getUint32(b + 16, true) !== 0) good = false;           // dwBlockStart
      if (dv.getUint32(b + 20, true) !== cues[i]) good = false;     // dwSampleOffset
    }
    ok(good, "every cue point: name=i+1, fccChunk='data', starts=0, offset=frame");
  }
  o += 8 + sz + (sz & 1);
}
ok(order.join(",") === "fmt ,cue ,data", `chunk order is exactly fmt,cue,data (got ${order.join(",")})`);
ok(afterData === 0, "nothing follows the data chunk");
ok(o === wav.length, `parser consumed exactly ${wav.length} bytes`);
ok(!order.includes("LIST"), "no LIST/INFO chunk present");

const noCue = M.encodeWav(chans, SR, 1, null);
ok(!Array.from({length: noCue.length - 3}, (_, i) =>
     String.fromCharCode(noCue[i], noCue[i+1], noCue[i+2], noCue[i+3])).includes("cue "),
   "plain export omits the cue chunk entirely");

const st = M.encodeWav([sine.slice(0,1000), sine.slice(0,1000)], SR, 2, null);
const sdv = new DataView(st.buffer);
ok(sdv.getUint16(22, true) === 2 && sdv.getUint16(32, true) === 4,
   "stereo: numChannels=2, blockAlign=4");
const mono = M.encodeWav([sine.slice(0,1000), sine.slice(0,1000)], SR, 1, null);
ok(new DataView(mono.buffer).getUint16(22, true) === 1, "stereo source -> mono output mixes down");

// ---------------------------------------------------------------
console.log("\n=== zip ===");
const zip = await M.makeZip([
  {name: "a_str.wav", data: wav},
  {name: "b_str.wav", data: M.encodeWav(chans, SR, 1, [0, 1000])},
]);
const zb = Buffer.from(await zip.arrayBuffer());
fs.writeFileSync(path.join(HERE, ".tmp-out.zip"), zb);
ok(zb.readUInt32LE(0) === 0x04034b50, "zip local header signature");
ok(zb.readUInt32LE(zb.length - 22) === 0x06054b50, "EOCD signature at expected offset");
ok(zb.readUInt16LE(zb.length - 14) === 2, "EOCD records 2 entries");

for (const f of [EXT, path.join(HERE, ".tmp-out.zip")])
  { try { fs.unlinkSync(f); } catch {} }

console.log(fails ? `\n${fails} FAILURE(S)` : "\nall green");
process.exit(fails ? 1 : 0);
