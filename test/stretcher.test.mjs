/* Tests import the real modules directly. There is no extraction step —
   the old grab() string-scraper is gone along with the constraint that
   every tested function stay top-level with an unindented closing brace. */
import { stretch, resample, crunch, processChannel, resolveParams, processBuffer }
  from "../src/dsp/stretch.mjs";
import { detectTransients, MAX_SLICES } from "../src/dsp/transients.mjs";
import { encodeWav, mixdown } from "../src/wav.mjs";
import { crc32, zipParts } from "../src/zip.mjs";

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
  const out = stretch(sine, ratio, 1764, 200, "lin", false, 0);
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

// INVARIANT 1: the crossfade must sum to unity. On DC input, output should
// stay flat at 1.0 everywhere except the very start/end. This is the test
// that catches an inverted fade, which shows up as periodic dips — audible
// as a click train, easily mistaken for "authentic Akai grit".
const dc = new Float32Array(SR).fill(1.0);
const dcOut = stretch(dc, 2.0, 1764, 300, "lin", false, 0);
let minMid = Infinity, maxMid = -Infinity;
for (let i = 2000; i < dcOut.length - 2000; i++) {
  if (dcOut[i] < minMid) minMid = dcOut[i];
  if (dcOut[i] > maxMid) maxMid = dcOut[i];
}
ok(minMid > 0.97 && maxMid < 1.03,
   `DC through crossfade stays flat: ${minMid.toFixed(4)} .. ${maxMid.toFixed(4)} (want ~1.0)`);

const eq = stretch(dc, 2.0, 1764, 300, "pow", false, 0);
let mn2 = Infinity;
for (let i = 2000; i < eq.length - 2000; i++) if (eq[i] < mn2) mn2 = eq[i];
ok(mn2 > 0.99, `equal-power curve on DC: min ${mn2.toFixed(4)} (bulges, never dips)`);

const intell = stretch(sine, 2.0, 1764, 200, "lin", true, 880);
ok(intell.length === dcOut.length, `intell mode returns same length as cyclic`);

// ---------------------------------------------------------------
console.log("\n=== resample / crunch ===");
const half = resample(sine, 2.0, "lin");
ok(half.length === Math.floor(SR / 2), `+12st halves length: ${half.length}`);
const dbl = resample(sine, 0.5, "lin");
ok(dbl.length === SR * 2, `-12st doubles length: ${dbl.length}`);
const cr = crunch(sine, 8, 22050, SR);
const lv = new Set(Array.from(cr.slice(0, 5000), v => Math.round(v * 128)));
ok(lv.size <= 256, `8-bit crunch quantises to <=256 levels (got ${lv.size})`);

// ---------------------------------------------------------------
console.log("\n=== params / chain ===");
// resolveParams replaces the old DOM-reading readParams(). Same maths,
// plain values in.
const p = resolveParams(
  {ratio:2, spliceMs:40, xfadePct:30, curve:"lin", mode:"cyclic",
   semi:12, interp:"lin", bits:16, dsr:44100}, SR);
ok(p.splice === Math.round(40/1000*SR), `splice ms -> ${p.splice} frames`);
ok(p.xfade === Math.round(p.splice * 0.30), `xfade 30% -> ${p.xfade} frames`);
ok(Math.abs(p.rate - 2) < 1e-9, `+12 semitones -> rate ${p.rate}`);
ok(p.intell === false, "mode cyclic -> intell false");
ok(resolveParams({ratio:1, spliceMs:40, xfadePct:0, curve:"lin", mode:"intell",
                  semi:0, interp:"lin", bits:16, dsr:44100}, SR).intell === true,
   "mode intell -> intell true");

// Chain order is stretch -> resample -> crunch. Crunch last means the
// output is quantised, not smoothed by interpolation afterwards.
const chained = processChannel(sine, resolveParams(
  {ratio:2, spliceMs:40, xfadePct:12, curve:"lin", mode:"cyclic",
   semi:0, interp:"lin", bits:4, dsr:44100}, SR), SR);
const chainLevels = new Set(Array.from(chained.slice(1000, 20000), v => Math.round(v * 8)));
ok(chainLevels.size <= 17, `4-bit output stays quantised through the chain (${chainLevels.size} levels)`);

// processBuffer works on anything AudioBuffer-shaped, so it is testable
// off-browser.
const fakeBuf = {
  numberOfChannels: 2, sampleRate: SR,
  getChannelData: () => sine,
};
const pb = processBuffer(fakeBuf,
  {ratio:2, spliceMs:40, xfadePct:12, curve:"lin", mode:"cyclic",
   semi:0, interp:"lin", bits:16, dsr:44100});
ok(pb.length === 2, "processBuffer returns one array per channel");
ok(Math.abs(pb[0].length - SR * 2) <= 1, `processBuffer doubles length at ratio 2 (${pb[0].length})`);

// ---------------------------------------------------------------
console.log("\n=== transients ===");
// Click track: impulses every 200ms should be found, and the 128 cap holds.
const clicks = new Float32Array(SR * 2);
for (let t = 0; t < 10; t++) {
  const at = Math.floor(t * 0.2 * SR);
  for (let i = 0; i < 200; i++) clicks[at + i] = (1 - i/200) * 0.9;
}
const tr = detectTransients(clicks, SR, 0.30);
ok(tr.length >= 8 && tr.length <= 12, `finds ~10 clicks (got ${tr.length})`);
ok(tr.every((v, i) => i === 0 || v > tr[i-1]), "transients returned in ascending order");
ok(tr.length <= MAX_SLICES, `never exceeds the ${MAX_SLICES}-slice cap`);
ok(detectTransients(new Float32Array(100), SR, 0.3).length === 0, "too-short input yields no transients");

// ---------------------------------------------------------------
console.log("\n=== wav encode: strict M8 parse ===");
const chans = [sine.slice(0, 10000)];
const cues = [0, 2500, 5000, 7500];
const wav = encodeWav(chans, SR, 1, cues);
const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
const tag = o => String.fromCharCode(wav[o], wav[o+1], wav[o+2], wav[o+3]);

ok(tag(0) === "RIFF" && tag(8) === "WAVE", "RIFF/WAVE header");
ok(dv.getUint32(4, true) === wav.length - 8,
   `RIFF size ${dv.getUint32(4,true)} == filesize-8 (${wav.length - 8})`);

// INVARIANT 3: walk chunks the way the M8's strict sequential parser would.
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

const noCue = encodeWav(chans, SR, 1, null);
ok(!Array.from({length: noCue.length - 3}, (_, i) =>
     String.fromCharCode(noCue[i], noCue[i+1], noCue[i+2], noCue[i+3])).includes("cue "),
   "plain export omits the cue chunk entirely");

const st = encodeWav([sine.slice(0,1000), sine.slice(0,1000)], SR, 2, null);
const sdv = new DataView(st.buffer);
ok(sdv.getUint16(22, true) === 2 && sdv.getUint16(32, true) === 4,
   "stereo: numChannels=2, blockAlign=4");
const mono = encodeWav([sine.slice(0,1000), sine.slice(0,1000)], SR, 1, null);
ok(new DataView(mono.buffer).getUint16(22, true) === 1, "stereo source -> mono output mixes down");

const mixed = mixdown([new Float32Array([1, 1]), new Float32Array([-1, 0])]);
ok(mixed.length === 1 && mixed[0][0] === 0 && mixed[0][1] === 0.5,
   "mixdown averages channels");

// ---------------------------------------------------------------
console.log("\n=== zip ===");
// zipParts returns raw byte chunks, so the layout is checkable without Blob.
const parts = zipParts([
  {name: "a_str.wav", data: wav},
  {name: "b_str.wav", data: encodeWav(chans, SR, 1, [0, 1000])},
]);
const total = parts.reduce((a, b) => a + b.length, 0);
const zb = new Uint8Array(total);
let zo = 0;
for (const part of parts) { zb.set(part, zo); zo += part.length; }
const zdv = new DataView(zb.buffer);

ok(zdv.getUint32(0, true) === 0x04034b50, "zip local header signature");
ok(zdv.getUint32(zb.length - 22, true) === 0x06054b50, "EOCD signature at expected offset");
ok(zdv.getUint16(zb.length - 14, true) === 2, "EOCD records 2 entries");
ok(crc32(new Uint8Array([0])) === 0xd202ef8d, "crc32 matches the known value for a single zero byte");

console.log(fails ? `\n${fails} FAILURE(S)` : "\nall green");
process.exit(fails ? 1 : 0);
