// Bakes the still pictures of the welcome page (src/assets/welcome) from its own water shaders.
// Run it again after changing src/components/first-run/welcome/shaders.ts:
//   CHROME=<path of a Chromium or chrome-headless-shell> node scripts/welcome-art.mjs
// It needs a graphics card, and cwebp on the PATH.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  dayShader,
  nightShader,
  pierShader,
  VERTEX,
} from "../src/components/first-run/welcome/shaders.ts";

const OUT = resolve("src/assets/welcome");
const S = 4;
const PASSES = 12;
// Wide enough for a 32:9 screen. Day is held at its right-hand edge, night in the middle.
const PICTURES = [
  { name: "night", shader: nightShader(S), w: 3456, h: 960, set: { T: 6, HY: 0.075 }, q: 84 },
  { name: "day", shader: dayShader(S), w: 3456, h: 960, set: { T: 6 }, q: 70 },
  // Cut out of a picture 3200 x 2000. day-scene.tsx puts them back by the same numbers.
  { name: "day-pier", shader: pierShader(S), at: [2080, 440], w: 720, h: 1560, set: { BOAT: 0 } },
  { name: "day-boat", shader: pierShader(S), at: [1890, 940], w: 380, h: 600, set: { BOAT: 1 } },
];

const page = (p) => `<!doctype html><canvas id=c width=${p.w} height=${p.h}></canvas><pre id=o></pre>
<script>const P=${JSON.stringify(p)};
const g=c.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false,premultipliedAlpha:true}),R=g.createProgram();
for(const [t,s] of [[g.VERTEX_SHADER,${JSON.stringify(VERTEX)}],[g.FRAGMENT_SHADER,P.shader]]){const x=g.createShader(t);g.shaderSource(x,s);g.compileShader(x);if(!g.getShaderParameter(x,g.COMPILE_STATUS))o.textContent='ERR '+g.getShaderInfoLog(x);g.attachShader(R,x)}
g.linkProgram(R);g.useProgram(R);const u=n=>g.getUniformLocation(R,n);
g.uniform2f(u('R'),...(P.at?[3200,2000]:[P.w,P.h]));if(P.at)g.uniform2f(u('AT'),...P.at);for(const k in P.set)g.uniform1f(u(k),P.set[k]);
g.uniform4f(u('B'),1e3,0,1,1);
g.enable(g.BLEND);g.blendFunc(g.CONSTANT_ALPHA,g.ONE_MINUS_CONSTANT_ALPHA);
for(let i=0;i<${PASSES};i++){g.blendColor(0,0,0,1/(i+1));g.uniform1f(u('N'),i*${S});g.drawArrays(g.TRIANGLES,0,3);g.finish()}
if(!o.textContent)o.textContent=c.toDataURL('image/png')</script>`;

const dir = mkdtempSync(join(tmpdir(), "welcome-art-"));
mkdirSync(OUT, { recursive: true });
try {
  for (const p of PICTURES) {
    writeFileSync(join(dir, "page.html"), page(p));
    const dom = execFileSync(
      process.env.CHROME,
      ["--headless", "--mute-audio", "--use-angle=metal", "--dump-dom", `file://${dir}/page.html`],
      { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] },
    ).toString();
    const png = dom.match(/data:image\/png;base64,([^<]+)/)?.[1];
    if (!png) throw new Error(`${p.name}: ${dom.match(/ERR[^<]*/)?.[0] ?? "no picture"}`);
    writeFileSync(join(dir, `${p.name}.png`), Buffer.from(png, "base64"));
    const out = join(OUT, `${p.name}.webp`);
    execFileSync("cwebp", ["-quiet", "-m", "6", "-sharp_yuv", "-q", String(p.q ?? 84), join(dir, `${p.name}.png`), "-o", out]);
    console.log(out);
  }
} finally {
  rmSync(dir, { recursive: true });
}
