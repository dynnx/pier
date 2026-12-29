import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const server = resolve(import.meta.dirname, "..");

/** A small server folder and Pier app; its "vite" copies public/ like the real one. */
function setUp(t, { pdfjs = true, copies = "cpSync('public', out, { recursive: true });" } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "update-web-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  };
  put("server/package.json", "{}");
  put("server/web/index.html", "old");
  cpSync(join(server, "scripts"), join(folder, "server/scripts"), { recursive: true });
  put("app/package.json", "{}");
  put("app/src/lib/server/boot.ts", "");
  put("app/public/plugin-worker.js", "");
  mkdirSync(join(folder, "app/scripts"));
  cpSync(join(server, "../app/scripts/pdfjs-assets.mjs"), join(folder, "app/scripts/pdfjs-assets.mjs"));
  if (pdfjs) {
    put("app/node_modules/pdfjs-dist/cmaps/a.bcmap", "map");
    put("app/node_modules/pdfjs-dist/standard_fonts/a.pfb", "font");
    put("app/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs", "worker");
  }
  put(
    "app/node_modules/vite/bin/vite.js",
    `const { cpSync, writeFileSync } = require("node:fs"); const out = process.argv[process.argv.indexOf("--outDir") + 1]; ${copies} writeFileSync(out + "/index.html", "new");`,
  );
  const run = spawnSync(process.execPath, [join(folder, "server/scripts/update-web.mjs"), join(folder, "app")], { encoding: "utf8" });
  return { run, web: join(folder, "server/web") };
}
const page = (web) => readFileSync(join(web, "index.html"), "utf8");

const skip = existsSync(join(server, "../app/scripts/pdfjs-assets.mjs")) ? false : "the Pier app is not next to the server here";

test("an app folder that was never built still gives a web/ that opens PDF books", { skip }, (t) => {
  const { run, web } = setUp(t);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(page(web), "new");
  for (const name of ["pdf.worker.min.mjs", "cmaps/a.bcmap", "standard_fonts/a.pfb"]) assert.ok(existsSync(join(web, "pdfjs", name)), name);
});

test("web/ stays as it was when the PDF reader's files can't be prepared", { skip }, (t) => {
  const { run, web } = setUp(t, { pdfjs: false });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /could not be prepared/);
  assert.equal(page(web), "old");
});

test("web/ stays as it was when the build leaves the PDF reader's files out", { skip }, (t) => {
  const { run, web } = setUp(t, { copies: "writeFileSync(out + '/plugin-worker.js', '');" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /pdf\.worker\.min\.mjs is missing/);
  assert.equal(page(web), "old");
});
