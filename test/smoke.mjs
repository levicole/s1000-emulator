/* End-to-end smoke test — drives the real app in headless Chrome over CDP.

   Verifies what unit tests structurally cannot: that index.html loads
   src/main.mjs as an ES module without console errors, that a decoded
   AudioBuffer survives the DSP chain in the browser, and that export
   produces a WAV whose cue chunk the M8 would accept.

   No dependencies — raw CDP over the WebSocket that Chrome exposes with
   --remote-debugging-port. Needs a local Chrome and `npm start` running.

     node test/smoke.mjs [http://localhost:8787]
*/
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const URL_UNDER_TEST = process.argv[2] || "http://localhost:8787";
const CHROME = process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9222 + (process.pid % 500);

let fails = 0;
const ok = (cond, msg) => {
  console.log((cond ? "  PASS  " : "  FAIL  ") + msg);
  if (!cond) fails++;
};

if (!fs.existsSync(CHROME)) {
  console.error(`no Chrome at ${CHROME} — set CHROME_PATH`);
  process.exit(2);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bs-smoke-"));
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required",
  "--mute-audio",
  "about:blank",
], {stdio: "ignore"});

const cleanup = () => {
  try { chrome.kill("SIGKILL"); } catch {}
  try { fs.rmSync(profile, {recursive: true, force: true}); } catch {}
};
process.on("exit", cleanup);

/* Wait for the debugger endpoint, then open a WebSocket to the page target. */
async function connect(){
  let info = null;
  for (let i = 0; i < 60; i++){
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok){ info = await r.json(); break; }
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  if (!info) throw new Error("Chrome debugger never came up");

  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = m => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)){
      const {resolve, reject} = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, {resolve, reject});
    ws.send(JSON.stringify({id: n, method, params}));
  });
  return {send, events};
}

/* Evaluate an async expression in the page and return its JSON value. */
async function evaluate(send, expression){
  const r = await send("Runtime.evaluate", {
    expression, awaitPromise: true, returnByValue: true,
  });
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description || "page threw");
  return r.result.value;
}

const {send, events} = await connect();
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");

console.log(`\n=== load ${URL_UNDER_TEST} ===`);
await send("Page.navigate", {url: URL_UNDER_TEST});
await evaluate(send, `new Promise(r => {
  if (document.readyState === "complete") return r(1);
  window.addEventListener("load", () => r(1), {once:true});
})`);
// Module scripts execute after load fires; give main.mjs a beat to wire up.
await new Promise(r => setTimeout(r, 400));

const errors = events
  .filter(e => e.method === "Log.entryAdded" && e.params.entry.level === "error")
  .map(e => e.params.entry.text)
  .concat(events
    .filter(e => e.method === "Runtime.exceptionThrown")
    .map(e => e.params.exceptionDetails.exception?.description || "exception"));
ok(errors.length === 0, `no console errors${errors.length ? " — " + errors.join(" | ") : ""}`);

ok(await evaluate(send, `typeof window.__stretcher === "object"`),
   "src/main.mjs loaded as an ES module and exposed its test hook");
ok(await evaluate(send, `document.querySelectorAll(".row").length > 0`),
   "parameter rows rendered");

// The canvas must have been sized by draw() — proves the render path ran.
ok(await evaluate(send, `document.getElementById("wave").width > 0`),
   "waveform canvas was sized by draw()");

console.log("\n=== DSP in the browser ===");
// Synthesise a break-ish AudioBuffer in-page (impulses + tone), push it
// through the real pipeline, and read back what the app computed.
const dsp = await evaluate(send, `(async () => {
  const H = window.__stretcher;
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const sr = ac.sampleRate;
  const buf = ac.createBuffer(1, sr, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < sr; i++) d[i] = Math.sin(2*Math.PI*220*i/sr) * 0.5;
  for (let t = 0; t < 4; t++){
    const at = Math.floor(t * 0.25 * sr);
    for (let i = 0; i < 300; i++) d[at+i] = (1 - i/300) * 0.95;
  }
  H.S.files.push({name:"smoke", buf, slices:null, edited:false});
  H.S.cur = 0;
  H.reprocess();

  const outLen = H.S.processed[0].length;
  let bad = 0, peak = 0;
  for (let i = 0; i < outLen; i++){
    const v = H.S.processed[0][i];
    if (!Number.isFinite(v)) bad++;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }

  H.setSlices([0, Math.floor(outLen/4), Math.floor(outLen/2)]);
  const wav = H.encodeWav(H.S.processed, H.S.procRate, 1, H.S.files[0].slices);

  return {sr, srcLen: sr, outLen, bad, peak,
          ratio: +document.getElementById("ratio").value,
          slices: H.S.files[0].slices.length,
          wav: Array.from(wav.slice(0, 64)),
          wavLen: wav.length,
          lcdLen: document.getElementById("lcdlen").textContent,
          lcdSlices: document.getElementById("lcdslices").textContent};
})()`);

ok(dsp.bad === 0, "no NaN/Inf in browser-processed audio");
ok(dsp.peak > 0.3 && dsp.peak < 1.01, `peak ${dsp.peak.toFixed(3)} in range`);
ok(Math.abs(dsp.outLen - dsp.srcLen * dsp.ratio) <= 2,
   `stretch at ${dsp.ratio}x: ${dsp.srcLen} -> ${dsp.outLen} frames`);
ok(dsp.slices === 3, `three slice markers set (got ${dsp.slices})`);
ok(dsp.lcdSlices === "03", `LCD slice readout updated to 03 (got ${dsp.lcdSlices})`);
ok(/^\d+\.\d\dS$/.test(dsp.lcdLen), `LCD length readout formatted (${dsp.lcdLen})`);

// Check the exported header the way the M8's parser would.
const b = Uint8Array.from(dsp.wav);
const tag = o => String.fromCharCode(b[o], b[o+1], b[o+2], b[o+3]);
ok(tag(0) === "RIFF" && tag(8) === "WAVE", "exported WAV has RIFF/WAVE header");
ok(tag(12) === "fmt ", "fmt is the first chunk");
ok(tag(36) === "cue ", "cue follows fmt when markers are set");
ok(dsp.wavLen > 1000, `exported ${dsp.wavLen} bytes`);

console.log("\n=== transients + reset ===");
const ui = await evaluate(send, `(async () => {
  document.getElementById("btnTrans").click();
  const afterTrans = window.__stretcher.S.files[0].slices.length;
  document.getElementById("btnEven").click();
  const afterEven = window.__stretcher.S.files[0].slices.length;
  document.getElementById("btnClearSl").click();
  const afterClear = window.__stretcher.S.files[0].slices.length;
  document.getElementById("btnReset").click();
  return {afterTrans, afterEven, afterClear,
          ratio: document.getElementById("ratio").value,
          ratioLabel: document.getElementById("ratioV").textContent};
})()`);
ok(ui.afterTrans >= 4, `transient detect found ${ui.afterTrans} slices on the click track`);
ok(ui.afterEven === 16, `even divide produced 16 slices (got ${ui.afterEven})`);
ok(ui.afterClear === 0, "clear removed all slices");
ok(ui.ratio === "2" && ui.ratioLabel === "200%",
   `reset restored ratio to 2 / "200%" (got ${ui.ratio} / "${ui.ratioLabel}")`);

// Screenshot the running app.
const shot = await send("Page.captureScreenshot", {format: "png"});
const outPng = path.join(path.dirname(new URL(import.meta.url).pathname), "smoke.png");
fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));
console.log(`\nscreenshot -> ${outPng}`);

console.log(fails ? `\n${fails} FAILURE(S)` : "\nall green");
process.exit(fails ? 1 : 0);
