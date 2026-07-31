/* Build = copy the deployable files into dist/.

   There is no bundler and no transpiler on purpose. index.html loads
   src/main.mjs as a native ES module and every import is a relative
   path with an extension, which browsers resolve natively and
   Cloudflare's asset server serves as-is.

   The only job here is to keep CLAUDE.md, tests, and the wrangler
   config out of the published directory. */
import fs from "node:fs";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const DIST = path.join(HERE, "dist");

const INCLUDE = ["index.html", "src"];

fs.rmSync(DIST, {recursive: true, force: true});
fs.mkdirSync(DIST, {recursive: true});

let count = 0;
for (const entry of INCLUDE){
  const from = path.join(HERE, entry), to = path.join(DIST, entry);
  const stat = fs.statSync(from);
  if (stat.isDirectory()) fs.cpSync(from, to, {recursive: true});
  else fs.copyFileSync(from, to);
  count += stat.isDirectory()
    ? fs.readdirSync(from, {recursive: true}).filter(f =>
        fs.statSync(path.join(from, f)).isFile()).length
    : 1;
}

console.log(`built dist/ — ${count} files`);
