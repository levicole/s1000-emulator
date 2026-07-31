import { S, AC, $ } from "./ui/state.mjs";
import { clamp } from "./dsp/util.mjs";
import { processBuffer } from "./dsp/stretch.mjs";
import { detectTransients, MAX_SLICES } from "./dsp/transients.mjs";
import { encodeWav } from "./wav.mjs";
import { makeZip } from "./zip.mjs";
import { draw, cv } from "./ui/waveform.mjs";
import { currentSlices, setSlices, evenSlices, onSlicesChanged } from "./ui/slices.mjs";

/* ============================================================
   controls — read the panel into a plain object for the DSP
   ============================================================ */
function controls(){
  return {
    ratio:    +$("ratio").value,
    spliceMs: +$("splice").value,
    xfadePct: +$("xfade").value,
    curve:    $("fadecurve").value,
    mode:     $("mode").value,
    semi:     +$("semi").value,
    interp:   $("interp").value,
    bits:     +$("bits").value,
    dsr:      +$("dsr").value,
  };
}

/* ============================================================
   file handling
   ============================================================ */
async function addFiles(list){
  const ac = AC();
  for (const f of list){
    if (!/\.(wav|aif|aiff|mp3|flac|ogg|m4a)$/i.test(f.name) && !f.type.startsWith("audio")) continue;
    try{
      const buf = await ac.decodeAudioData(await f.arrayBuffer());
      S.files.push({name: f.name.replace(/\.[^.]+$/, ""), buf, slices: null, edited: false});
    }catch{ log(`skipped ${f.name} — could not decode`); }
  }
  renderQueue();
  if (S.cur < 0 && S.files.length) select(0);
}

function select(i){
  S.cur = i;
  reprocess();
  renderQueue();
}

function reprocess(){
  const f = S.files[S.cur];
  if (!f){ S.processed = null; S.peaks = null; draw(); refreshMeta(); return; }
  S.processed = processBuffer(f.buf, controls());
  S.procRate  = f.buf.sampleRate;
  S.peaks = null;
  // slices live in processed-sample space, so rescale on reprocess
  if (f.slices && f.lastLen && f.lastLen !== S.processed[0].length){
    const k = S.processed[0].length / f.lastLen;
    f.slices = f.slices.map(v => Math.min(S.processed[0].length-1, Math.round(v*k)));
  }
  f.lastLen = S.processed[0].length;
  refreshMeta(); draw();
}

function refreshMeta(){
  const f = S.files[S.cur];
  $("lcdname").textContent = f ? f.name.slice(0,22).toUpperCase() : "—";
  if (S.processed){
    const secs = S.processed[0].length / S.procRate;
    $("lcdlen").textContent = secs.toFixed(2) + "S";
    $("lcdslices").textContent = String((f.slices||[]).length).padStart(2,"0");
    $("hdrstat").textContent =
      `${S.processed.length}ch · ${(S.procRate/1000).toFixed(1)}k · ${S.processed[0].length} frames`;
    $("lcdfoot").textContent =
      `${$("mode").value === "intell" ? "INTELL" : "CYCLIC"} · ` +
      `${Math.round(+$("ratio").value*100)}% · splice ${$("splice").value}ms · ` +
      `xfade ${$("xfade").value}% · ${$("semi").value>0?"+":""}${$("semi").value}st`;
  } else {
    $("lcdlen").textContent = "—"; $("lcdslices").textContent = "00";
    $("hdrstat").textContent = "no sample loaded";
    $("lcdfoot").textContent = "Drop breaks below to begin";
  }
}

function renderQueue(){
  const q = $("queue"); q.innerHTML = "";
  S.files.forEach((f, i) => {
    const li = document.createElement("li");
    if (i === S.cur) li.className = "sel";
    li.innerHTML =
      `<span class="nm">${f.name}</span>` +
      `<span class="sl">${f.slices ? f.slices.length : 0}</span>` +
      `<span class="x" title="Remove">&times;</span>`;
    li.onclick = e => {
      if (e.target.classList.contains("x")){
        S.files.splice(i,1);
        if (S.cur >= S.files.length) S.cur = S.files.length - 1;
        S.cur >= 0 ? select(S.cur) : (S.processed = null, draw(), refreshMeta(), renderQueue());
      } else select(i);
    };
    q.appendChild(li);
  });
}

onSlicesChanged(() => { refreshMeta(); draw(); renderQueue(); });

/* drop zone */
const drop = $("drop"), picker = $("picker");
drop.onclick = () => picker.click();
picker.onchange = () => { addFiles([...picker.files]); picker.value = ""; };
["dragenter","dragover"].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave","drop"].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => addFiles([...e.dataTransfer.files]));
window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => e.preventDefault());

/* ============================================================
   slice buttons + canvas interaction
   ============================================================ */
$("btnEven").onclick = () => {
  if (!S.processed) return;
  setSlices(evenSlices(+$("sliceN").value, S.processed[0].length));
};
$("btnTrans").onclick = () => {
  if (!S.processed) return;
  setSlices(detectTransients(S.processed[0], S.procRate, +$("sens").value));
};
$("btnClearSl").onclick = () => setSlices([]);

let drag = -1;
const xToFrame = e => {
  const r = cv().getBoundingClientRect();
  const x = clamp((e.clientX - r.left) / r.width, 0, 1);
  return Math.floor(x * S.processed[0].length);
};
const hitMarker = e => {
  const sl = currentSlices(); if (!sl || !sl.length) return -1;
  const r = cv().getBoundingClientRect(), len = S.processed[0].length;
  for (let i = 0; i < sl.length; i++){
    const mx = r.left + sl[i]/len * r.width;
    if (Math.abs(e.clientX - mx) < 6) return i;
  }
  return -1;
};
cv().addEventListener("pointerdown", e => {
  if (!S.processed) return;
  const hit = hitMarker(e);
  if (hit >= 0){
    if (e.altKey){
      const sl = currentSlices().slice(); sl.splice(hit,1); setSlices(sl);
    } else { drag = hit; cv().setPointerCapture(e.pointerId); }
  } else {
    setSlices([...(currentSlices()||[]), xToFrame(e)]);
  }
});
cv().addEventListener("pointermove", e => {
  if (drag < 0) return;
  const sl = currentSlices().slice(); sl[drag] = xToFrame(e); setSlices(sl);
  drag = (currentSlices()||[]).indexOf(
    clamp(xToFrame(e), 0, S.processed[0].length-1));
});
cv().addEventListener("pointerup", () => { drag = -1; });

/* ============================================================
   preview
   ============================================================ */
function stop(){ if (S.node){ try{ S.node.stop(); }catch{} S.node = null; } }
$("btnStop").onclick = stop;
$("btnPlay").onclick = () => {
  if (!S.processed) return;
  stop();
  const ac = AC();
  const b = ac.createBuffer(S.processed.length, S.processed[0].length, S.procRate);
  S.processed.forEach((c, i) => b.copyToChannel(c, i));
  const n = ac.createBufferSource();
  n.buffer = b; n.connect(ac.destination); n.start();
  S.node = n;
};

/* ============================================================
   export
   ============================================================ */
function log(m){ $("log").textContent = m; }

function slicesFor(f, chans){
  if ($("wcue").value === "0") return null;
  if (f.slices && f.slices.length) return f.slices;
  // unedited files in a batch inherit the panel's slice setting
  return evenSlices(+$("sliceN").value, chans[0].length);
}

function download(blob, name){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

$("btnOne").onclick = () => {
  const f = S.files[S.cur];
  if (!f || !S.processed) return;
  const wav = encodeWav(S.processed, S.procRate, +$("chans").value,
                        slicesFor(f, S.processed));
  download(new Blob([wav], {type:"audio/wav"}), f.name + "_str.wav");
  log(`exported ${f.name}_str.wav`);
};

$("btnAll").onclick = async () => {
  if (!S.files.length) return;
  $("btnAll").disabled = true;
  const entries = [];
  const c = controls();
  for (let i = 0; i < S.files.length; i++){
    const f = S.files[i];
    log(`processing ${i+1}/${S.files.length} — ${f.name}`);
    await new Promise(r => setTimeout(r));       // let the UI breathe
    const chans = i === S.cur && S.processed ? S.processed : processBuffer(f.buf, c);
    const wav = encodeWav(chans, f.buf.sampleRate, +$("chans").value, slicesFor(f, chans));
    entries.push({name: `${f.name}_str.wav`, data: wav});
  }
  download(makeZip(entries), "stretched.zip");
  log(`done — ${entries.length} files written to stretched.zip`);
  $("btnAll").disabled = false;
};

/* ============================================================
   control readouts
   ============================================================ */
const fmt = {
  ratio:  v => Math.round(v*100) + "%",
  splice: v => v + " ms",
  xfade:  v => v + " %",
  semi:   v => (v>0?"+":"") + v + " st",
  bits:   v => String(v),
  dsr:    v => (v/1000).toFixed(1) + "k",
  sens:   v => (+v).toFixed(2),
};
let timer = null;
const readouts = {};
function bind(id, live){
  const el = $(id), out = $(id + "V");
  const upd = () => {
    if (out) out.textContent = fmt[id] ? fmt[id](el.value) : el.value;
    if (!live) return;
    clearTimeout(timer);
    timer = setTimeout(() => { reprocess(); }, 90);
  };
  readouts[id] = upd;
  el.addEventListener("input", upd);
  el.addEventListener("change", upd);
  upd();
}
const LIVE = ["ratio","splice","xfade","semi","bits","dsr"];
LIVE.forEach(id => bind(id, true));
["mode","fadecurve","interp"].forEach(id => $(id).addEventListener("change", reprocess));
bind("sens", false);

$("btnReset").onclick = () => {
  const d = {ratio:2, splice:40, xfade:12, semi:0, bits:16, dsr:44100};
  for (const k in d) $(k).value = d[k];
  $("mode").value = "cyclic"; $("fadecurve").value = "lin"; $("interp").value = "lin";
  LIVE.forEach(id => readouts[id]());   // refresh labels, don't re-register
  reprocess();
};

window.addEventListener("resize", () => { S.peaks = null; draw(); });
draw(); refreshMeta();

/* Exposed for the run-skill driver: lets a headless browser load audio
   and drive export without synthesising File drops or click events. */
window.__stretcher = { S, controls, processBuffer, encodeWav, setSlices, reprocess, addFiles };
