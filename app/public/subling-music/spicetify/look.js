/*
 * How the lyrics look inside Spotify (only there: spicetify/build.mjs puts this before mac/web/flow.js).
 * The same arrangement as in the other apps, in Spotify's own type and corners, with brighter lines
 * and a quieter background.
 */
(function (g) {
  'use strict';
  const SL = g.SL;
  if (!SL) return;
  /** What flow.js and mpv-glue.js do otherwise here. */
  SL.look = {
    /** Did the page move under a pointer that lies still? Then the line it now meets must not pause the song. */
    resting: (e) => e.screenX === mouse[0] && e.screenY === mouse[1],
  };
  let mouse = [];
  g.addEventListener('mousemove', (e) => (mouse = [e.screenX, e.screenY]), true);

  const page = document.createElement('style');
  page.textContent = `
body.music{background:color-mix(in srgb,var(--tint1,#1c1c1f) 50%,#121212);font-family:var(--sl-font,"Segoe UI",sans-serif)}
#art .bg,#art[data-lay^="flow"] .bg{opacity:.85;filter:blur(72px) saturate(1.35) brightness(calc(var(--dim,.42)*var(--shk,1)))}
#art .bg::after,#art[data-lay^="flow"] .bg::after{background:none}
#art[data-lay="flow-only"]:not(.head) :is(.t,.a){display:none}
#art[data-lay="flow-only"]:not(.head) .mid{height:28px}
#art .cover{border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.4)}
#art .note{font-size:20px;font-weight:700;color:#fff;text-wrap:balance}
`;
  document.head.append(page);

  SL.CSS = (SL.CSS || '') + `
.spot,.spot .sl-top,.spot .tpop,.spot .fl-box{font-family:var(--sl-font,"Segoe UI",sans-serif)}
.spot .fl-box{--idle:.46;--small:.97;line-height:1.25;text-shadow:none;-webkit-mask-image:linear-gradient(to bottom,transparent 10px,#000 72px,#000 calc(100% - 72px),transparent 100%);mask-image:linear-gradient(to bottom,transparent 10px,#000 72px,#000 calc(100% - 72px),transparent 100%)}
.spot .fl-row{padding:.34em .4em;border-radius:8px;pointer-events:auto;cursor:pointer}
.spot .fl-box.free .fl-row:not(.cur){opacity:.85}
.spot .fl-row:not(.cur):hover{opacity:1}
.spot .fl-p{font-family:var(--sl-title,inherit);font-weight:700;letter-spacing:-.01em;max-width:26em}
.spot .fl-row.r .fl-p,.spot .rtl .fl-p{margin-left:auto}
.spot .rtl .fl-row{text-align:right;transform-origin:right center}
.spot .rtl .fl-dots{direction:rtl;transform-origin:right center}
.spot .fl-r{opacity:1;font-weight:500}
.spot .fl-s{font-size:max(14px,.56em);font-weight:500;line-height:1.35;margin-top:.2em;opacity:1;max-width:46em}
.spot .fl-p .w{border-radius:4px}
.spot .fl-p .w:hover{background-color:rgba(255,255,255,.18)!important}
.spot .keys .fl-row:focus-visible{outline:2px solid #fff;outline-offset:-2px;border-radius:8px;opacity:1}
.spot .sl-top{top:8px}
.sl-sheet{top:max(12px,var(--spot-top,0px) + 4px)}
.sl-panel{top:var(--spot-top,0px)}
.spot .tb{max-width:none;background:none;box-shadow:none;border:0;border-radius:8px;-webkit-backdrop-filter:none;backdrop-filter:none}
.spot .tb .lvl{padding:0;background:none;font-size:12.5px}
.spot .tpop{background:#282828;border:0;border-radius:8px;box-shadow:0 16px 24px rgba(0,0,0,.35)}
.fl-back{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);height:36px;padding:0 18px;border:0;border-radius:999px;background:#fff;color:#121212;font:700 14px/36px var(--sl-font,"Segoe UI",sans-serif);white-space:nowrap;pointer-events:auto;cursor:pointer}
.fl-back[hidden]{display:none}
.fl-back:hover{background:#f0f0f0}
.fl-back:focus-visible{outline:2px solid #fff;outline-offset:3px}
`;
})(typeof globalThis !== 'undefined' ? globalThis : self);
