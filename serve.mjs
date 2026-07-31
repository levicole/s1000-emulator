/* Dev server — node:http only, no dependencies.

   This exists because index.html now loads src/main.mjs as an ES module,
   and browsers refuse module imports over file://. `open index.html`
   silently gives you a dead page; serve over http instead. */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const PORT = +(process.env.PORT || 8787);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".mjs":  "text/javascript; charset=utf-8",
  ".js":   "text/javascript; charset=utf-8",
  ".css":  "text/css; charset=utf-8",
  ".json": "application/json",
  ".wav":  "audio/wav",
};

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  let rel = url === "/" ? "index.html" : url.replace(/^\/+/, "");

  // Keep traversal inside ROOT.
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)){ res.writeHead(403).end("forbidden"); return; }

  fs.readFile(file, (err, body) => {
    if (err){ res.writeHead(404, {"content-type": "text/plain"}).end("not found: " + rel); return; }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    }).end(body);
  });
}).listen(PORT, () => {
  console.log(`break stretcher — http://localhost:${PORT}`);
});
