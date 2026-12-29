/*
 * Subling for the Mac: flowing lyrics. The whole song in big type, the line being sung bright, the
 * ones before it above and the next ones below, each with its translation; they move up as the song
 * goes. The lyrics window's usual look (mpv-glue.js, LAYOUTS.flow).
 *
 * The movement: each word of the line being sung fills from its first letter to its last, by the song's
 * own clock (paint below), so it is right after a pause, a jump or a nudge. A new line: every line has
 * its new place at once and glides there from the old one on a spring, one after the other (glide).
 *
 * The player (src/content/player.js) still does the work: which line is on, its words, colours and
 * translations, lookups and pausing. This draws its lines in its stage, in place of the single one,
 * and passes clicks and hovering on to it.
 */
(function (g) {
  'use strict';
  const SL = g.SL;
  if (!SL || !SL.Player || SL.Flow) return;

  const CSS = `
.fl-box{--idle:.38;--small:.94;position:absolute;inset:var(--fl-t,0px) 4% var(--fl-b,0px) auto;width:var(--fl-w,92%);overflow:hidden;pointer-events:none;font-size:var(--fl-fs,34px);line-height:1.22;color:#fff;-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 11%,#000 78%,transparent 100%);mask-image:linear-gradient(to bottom,transparent 0,#000 11%,#000 78%,transparent 100%)}
.fl-box[hidden]{display:none}
.fl-in{position:absolute;left:0;right:0;top:0}
.fl-row{padding:.42em .3em;opacity:calc(var(--idle)*(1 - .13*max(0,var(--far,0) - 1)));transform-origin:left center;transform:scale(var(--small));transition:opacity .35s ease-out,filter .35s ease-out,transform .45s cubic-bezier(.25,.8,.25,1)}
.fl-row.r{text-align:right;transform-origin:right center}
.fl-box.two .fl-tx{max-width:84%}
.fl-row.soft{filter:blur(calc(max(0,var(--far,0) - 1) * .02em))}
.fl-row.cur{opacity:1;filter:none;transform:none}
.fl-row.cur.over{opacity:var(--idle)}
.fl-box:is(.free,.point) .fl-row{filter:none}
.fl-row.cut{transition-property:filter,transform}
.fl-row.cur.fill{transition-property:filter,transform}
.fl-row.fill .u{--to:right;--edge:calc(var(--f,0) * (100% + .7em));-webkit-mask:linear-gradient(to var(--to),#000 calc(var(--edge) - .7em),rgba(0,0,0,var(--idle)) var(--edge)) 0 0/100% 100% repeat-y;mask:linear-gradient(to var(--to),#000 calc(var(--edge) - .7em),rgba(0,0,0,var(--idle)) var(--edge)) 0 0/100% 100% repeat-y;-webkit-mask-clip:no-clip;mask-clip:no-clip}
.fl-row.fill .u.rl{--to:left}
.fl-p .u.rb{display:inline-block}
.fl-p .u.ub{padding-block:.45em;background-clip:content-box!important;pointer-events:none}
.fl-p .ut{pointer-events:auto}
.fl-row.cur.fill :is(.fl-s,.fl-r){animation:fl-lit .35s ease-out}
@keyframes fl-lit{from{opacity:var(--idle)}}
.fl-dots{display:flex;align-items:center;gap:.32em;height:1.22em;padding:.42em .3em;transform-origin:left center;pointer-events:none}
.fl-dots i{width:.34em;height:.34em;border-radius:50%;background:#fff}
.fl-row:not(.cur):hover,.fl-box.free .fl-row:not(.cur){opacity:.72}
.fl-tx{display:inline-block;max-width:100%;pointer-events:auto;cursor:pointer;text-align:inherit}
.fl-p{font-weight:750;letter-spacing:-.012em;overflow-wrap:break-word;text-wrap:pretty}
.fl-r{font-size:.5em;font-weight:550;margin-top:.2em;opacity:.8}
.fl-s{font-size:max(13px,.56em);line-height:1.3;font-weight:650;margin-top:.28em;opacity:.86}
.fl-r:empty,.fl-s:empty{display:none}
.fl-p:has(rt){line-height:1.7}
.fl-p rt{font-size:.4em;font-weight:500;user-select:none}
.fl-p .gl{max-width:9em}
.hide-t .fl-p,.hide-t .fl-r,.fl-box.no-tr .fl-s{display:none}
.fl-row:not(.cur) :is(.w,.wt){text-decoration-line:none!important;background:none!important}
.fl-row.cur .w,.fl-row.cur .wt{text-decoration-thickness:3px;text-underline-offset:.14em}
.tr-blur .fl-s{filter:blur(.3em);transition:filter .15s}
.tr-blur .fl-tx:hover .fl-s{filter:none}
.p-blur .fl-row.cur .fl-p{filter:blur(.28em);transition:filter .15s}
.p-blur .fl-row.cur .fl-tx:hover .fl-p{filter:none}
.sl-stage.off .fl-box,.m-hide .fl-box{display:none}
.sl-stage.flowing .sl-subs{visibility:hidden;pointer-events:none}
.fl-row:focus{outline:none}
.keys .fl-row:focus-visible{outline:2px solid #0a84ff;outline-offset:2px;border-radius:10px;opacity:.9;filter:none}
.fl-live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.fl-box.calm :is(.fl-in,.fl-row){transition:none}.fl-box.calm .fl-row{transform:none}.fl-box.calm .fl-row.soft{filter:none}.fl-box.calm .fl-row.cur.fill :is(.fl-s,.fl-r){animation:none}
/* Light mode: the window is a brighter colour (CoverTint.swift), so the faded lines and the translations
   would wash out: stronger, with a soft shadow under the white. */
@media (prefers-color-scheme:light){.fl-box{--idle:.46;text-shadow:0 1px 3px rgba(0,0,0,.22)}.fl-row:not(.cur):hover,.fl-box.free .fl-row:not(.cur){opacity:.85}.fl-r{opacity:.92}.fl-s{opacity:1}}
`;
  // In the lyrics window the folded bar's tab has no picture edge to hang from: a pill under the title bar.
  SL.CSS = (SL.CSS || '') + `
.in-window .sl-tab{top:-4px;height:30px;padding:0 9px 0 6px;border:1px solid rgba(255,255,255,.1);border-radius:999px}
.tb-folded.in-window .sl-note{top:46px}
`;
  const LOOK = SL.look; // inside Spotify (spicetify/look.js): words in every line, and a way back once scrolled away
  const FREE_MS = LOOK ? 5000 : 3500; // after scrolling by hand, back to the song
  const AT = 0.45; // where the line being sung sits: its middle, from the top

  // The spring lines glide on: over by 2 %, still after about 0.8 s. Each line sets off a little after
  // the one before it.
  const DAMP = 0.78;
  const FREQ = 9; // rad/s
  const GLIDE_MS = 900;
  const STAGGER_MS = 30;
  const GAP_S = 4; // a pause this long gets the moving dots

  const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  let on = false;
  let size = null; // its width, type and the rest (set below), also for a player that comes later
  let box = null; // .fl-box
  let inner = null;
  let owner = null; // the player it is drawn in
  let rows = []; // [{ el, p, r, s, i, html, tr }]
  let lit = []; // the rows being sung (two for lines at the same time)
  let dots = null; // the three dots of a long pause, in the list while it lasts
  let gap = null; // that pause: { next (its line), from, to }
  let raf = 0;
  let painted = NaN; // the time last drawn
  let trackKey = '';
  let at = -2; // the line it stands at
  let offset = 0;
  let freeUntil = 0;
  let freeTimer = null;
  let back = null; // "Back to current line" (LOOK)
  let kept = null; // scrolled away (LOOK): the line in the middle, and how far off it is
  let trackId = '';
  let live = null; // read aloud by VoiceOver: the line being sung
  let said = -2;
  let byKeys = false; // the focus came from the keyboard (Tab), not a click

  /** The line to stand at: the one being sung, the last one in a pause, -1 before the first. */
  function standing(cues, cur, t) {
    if (cur.length) return cur[0];
    let k = -1;
    for (let i = 0; i < cues.length && cues[i].start <= t; i++) k = i;
    return k;
  }

  // ------------------------------------------------------------------ how far a line is sung
  const less = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  /** Do the lines change place at once? As the system says, or as chosen (size.glide: 'on' or 'off').
   * Only what moves: the words fill either way, that is a change of colour. */
  const still = () => (size && size.glide === 'on' ? false : (size && size.glide === 'off') || !!(less && less.matches));
  if (less && less.addEventListener) less.addEventListener('change', () => on && (fit(), place(true)));
  const weigh = (ch) => (/[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch) ? 2.2 : /[\p{L}\p{N}]/u.test(ch) ? 1 : /[,.;:!?…、。，！？؟،]/.test(ch) ? 1.6 : 0.6);

  /** [[place in the text, time], …], both going up: where the singing is. From the lyrics' word times;
   * without them a calm guess, by the length of the words (also where the line's own time is a guess).
   * until: the song's length. */
  function knots(text, cue, until) {
    if (!text) return null;
    const n = text.length;
    const w = cue.words;
    const out = [];
    // (nothing is drawn after the song's end: a last word that comes just before it is done by then)
    const done = () => {
      if (until > 0) for (const k of out) k[1] = Math.min(k[1], until - 0.1);
      return out;
    };
    if (w && w.length && text === cue.text) {
      if (w[0][0] > 0) out.push([0, cue.start]);
      w.forEach(([p, t], i) => {
        out.push([p, t]);
        const next = w[i + 1];
        if (next) out.push([p + text.slice(p, next[0]).trimEnd().length, next[2] == null ? next[1] : next[2]]);
        else if (p < n) {
          // How long the last word takes is not said: like the others, and no longer than the line.
          const pace = p > w[0][0] ? (t - w[0][1]) / (p - w[0][0]) : 0.1;
          out.push([n, Math.max(t + 0.1, Math.min(cue.end, t + Math.max(0.35, (n - p) * pace * 1.3)))]);
        }
      });
      return done();
    }
    const len = [];
    let sum = 0;
    for (const ch of text) {
      sum += weigh(ch);
      for (let i = 0; i < ch.length; i++) len.push(sum);
    }
    const takes = Math.min((cue.end - cue.start) * 0.9, 0.8 + sum * 0.17);
    out.push([0, cue.start]);
    len.forEach((v, i) => out.push([i + 1, cue.start + (v / sum) * takes]));
    return done();
  }
  function charAt(k, t) {
    let i = k.length - 1;
    while (i >= 0 && k[i][1] > t) i--;
    if (i < 0) return 0;
    const a = k[i];
    const b = k[i + 1];
    return b ? a[0] + ((b[0] - a[0]) * (t - a[1])) / (b[1] - a[1]) : a[0];
  }

  /** The long pause at `t`: before the first line, or between two. */
  function pause(cues, t) {
    let from = 0;
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (c.guess) return null;
      if (c.start > t) return t >= from && c.start - from >= GAP_S ? { next: i, from, to: c.start } : null;
      from = Math.max(from, c.end);
    }
    return null;
  }

  // The words of a row as they are drawn, with their places in its text. Readings and meanings over and
  // under a word are not of the text; they fill with their word.
  const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
  function base(n) {
    if (n.nodeType === 3) return n.data;
    if (n.nodeType !== 1 || /^R[TP]$/.test(n.tagName) || n.classList.contains('gl')) return '';
    if (n.tagName === 'BR') return ' ';
    return [...n.childNodes].map(base).join('');
  }
  function measure(r, rtl) {
    r.units = [];
    let text = '';
    const walk = (el) => {
      for (const n of [...el.childNodes]) {
        const s = base(n);
        const a = text.length + (s.length - s.trimStart().length);
        const word = n.nodeType === 1 && n.matches('.w, .xp');
        if (n.nodeType === 1 && !word && n.tagName !== 'BR') {
          walk(n);
          continue;
        }
        text += s;
        if (!s.trim()) continue;
        let u = n;
        if (!word) {
          u = document.createElement('span'); // a comma, a dash
          n.replaceWith(u);
          u.append(n);
        }
        u.classList.add('u');
        const plain = !u.querySelector('rt,.gl');
        if (plain) {
          // Marks above and below the letters (Thai, Vietnamese, Arabic) reach out of a word's box, and a
          // mask paints only the box: it is made taller. The mouse still finds only the word itself.
          const t = document.createElement('span');
          t.className = 'ut';
          t.append(...u.childNodes);
          u.append(t);
          u.classList.add('ub');
        }
        if (word && n.querySelector('rt')) u.classList.add('rb'); // (the reading is masked with it only in a box of its own)
        if (RTL.test(s) || (rtl && !/[\p{L}\p{N}]/u.test(s))) u.classList.add('rl');
        r.units.push({ el: u, a, b: a + s.trim().length, f: -1 });
      }
    };
    walk(r.p);
    r.knots = knots(text, r.cue, owner && owner.video ? owner.video.duration : 0);
  }

  /** Draws the song's moment: how far the line is sung, and the dots. Is there more to come? */
  function paint() {
    if (!on || !box || box.hidden || !owner || owner.destroyed) return false;
    const t = owner.time();
    const calm = still();
    let busy = false;
    for (const r of lit) {
      if (!r.units) measure(r, box.classList.contains('rtl'));
      else if (t === painted) {
        busy = busy || r.el.classList.contains('fill');
        continue;
      }
      let whole = true;
      if (r.knots) {
        const c = charAt(r.knots, t);
        for (const u of r.units) {
          const f = Math.max(0, Math.min(1, (c - u.a) / (u.b - u.a)));
          if (f < 1) whole = false;
          if (f === u.f || (f > 0 && f < 1 && Math.abs(f - u.f) < 0.003)) continue;
          u.f = f;
          u.el.style.setProperty('--f', f.toFixed(3));
        }
      }
      r.el.classList.toggle('fill', !whole);
      busy = busy || !whole;
    }
    if (gap && dots) {
      const g = Math.max(0, Math.min(1, (t - gap.from) / 0.5, (gap.to - t) / 0.4));
      const part = (t - gap.from) / (gap.to - gap.from);
      dots.style.opacity = g.toFixed(3);
      dots.style.transform = calm ? '' : `scale(${(0.6 + 0.4 * g + 0.05 * Math.sin((t - gap.from) * 2.6)).toFixed(3)})`;
      [...dots.children].forEach((d, i) => (d.style.opacity = (0.35 + 0.65 * Math.max(0, Math.min(1, part * 3 - i))).toFixed(3)));
      busy = true;
    }
    painted = t;
    return busy;
  }
  // Every frame, only while the song plays on screen and something fills. The player asks 20 times a
  // second anyway (render below): that starts it again, and draws a jump made in a pause.
  function run() {
    if (paint() && !raf && !owner.video.paused && document.visibilityState !== 'hidden') {
      raf = requestAnimationFrame(() => {
        raf = 0;
        run();
      });
    }
  }

  // ------------------------------------------------------------------ the glide
  /** A spring let go `d` away from its place at `v` a second: where it is after `ms`, and how fast. */
  function spring(d, v, ms) {
    const s = ms / 1000;
    const a = DAMP * FREQ;
    const w = FREQ * Math.sqrt(1 - DAMP * DAMP);
    const b = (v + a * d) / w;
    const e = Math.exp(-a * s);
    const x = e * (d * Math.cos(w * s) + b * Math.sin(w * s));
    return [x, e * (b * w * Math.cos(w * s) - d * w * Math.sin(w * s)) - a * x];
  }
  const parts = () => (dots && dots.isConnected ? [...rows, dots._row] : rows);
  function moving(r, now) {
    const g = r.g;
    if (!g || now > g.t0 + GLIDE_MS) return null;
    return now < g.t0 ? [g.d, g.v] : spring(g.d, g.v, now - g.t0);
  }
  function settle() {
    for (const r of parts()) {
      if (r.g) r.g.a.cancel();
      r.g = null;
    }
  }
  /** Where every line is on screen right now. */
  function places() {
    const now = performance.now();
    return new Map(parts().map((r) => {
      const m = moving(r, now);
      return [r, { y: offset + r.el.offsetTop + (m ? m[0] : 0), v: m ? m[1] : 0, m: !!m }];
    }));
  }
  /** From those places to the ones they have now. n: the line that leads. */
  function glide(from, n) {
    const now = performance.now();
    const h = box.clientHeight;
    const lead = rows[n] && from.get(rows[n]);
    const up = !lead || lead.y >= offset + rows[n].el.offsetTop;
    for (const r of parts()) {
      const was = from.get(r);
      const y = offset + r.el.offsetTop;
      if (r.g) r.g.a.cancel();
      r.g = null;
      const d = was ? Math.max(-h, Math.min(h, was.y - y)) : 0;
      if (Math.abs(d) < 0.5 && Math.abs(was ? was.v : 0) < 5) continue;
      const tall = r.el.offsetHeight;
      if (Math.max(y, y + d) + tall < -20 || Math.min(y, y + d) > h + 20) continue; // never in sight
      const m = r === (dots && dots._row) ? gap.next - 0.5 : +r.el.dataset.n;
      const wait = was.m ? 0 : Math.max(0, Math.min(8, (up ? m - n : n - m) + 1)) * STAGGER_MS;
      const frames = [];
      for (let ms = 0; ms <= GLIDE_MS; ms += 30) frames.push({ translate: `0 ${ms === GLIDE_MS ? 0 : spring(d, was.v, ms)[0].toFixed(2)}px` });
      r.g = { d, v: was.v, t0: now + wait, a: r.el.animate(frames, { duration: GLIDE_MS, delay: wait, fill: 'backwards' }) };
    }
  }

  function fit() {
    if (!box || !size) return;
    box.style.setProperty('--fl-w', size.w);
    box.style.setProperty('--fl-t', (size.top || 0) + 'px');
    box.style.setProperty('--fl-b', (size.bottom || 0) + 'px');
    box.style.setProperty('--fl-fs', size.fs.toFixed(1) + 'px');
    box.classList.toggle('calm', still());
    box.classList.toggle('no-tr', size.tr === false); // its own choice, apart from film subtitles
  }

  function build(player) {
    if (box && owner === player && box.isConnected) return;
    if (box) box.remove();
    owner = player;
    box = document.createElement('div');
    box.className = 'fl-box'; // not 'fl': that is the flag's place on the player's bar, in this same shadow root
    box.setAttribute('role', 'list');
    box.setAttribute('aria-label', 'Lyrics');
    const css = document.createElement('style');
    css.textContent = CSS;
    inner = document.createElement('div');
    inner.className = 'fl-in';
    live = document.createElement('div');
    live.className = 'fl-live';
    live.setAttribute('aria-live', 'polite');
    box.append(css, inner, live);
    dots = document.createElement('div');
    dots.className = 'fl-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.innerHTML = '<i></i><i></i><i></i>';
    dots._row = { el: dots };
    fit();
    player.stage.insertBefore(box, player.stage.firstChild);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => place(true)).observe(box);
    if (LOOK) {
      if (back) back.remove();
      back = document.createElement('button');
      back.type = 'button';
      back.className = 'fl-back';
      back.textContent = 'Back to current line';
      back.hidden = true;
      back.addEventListener('mousedown', (e) => (e.stopPropagation(), e.preventDefault()));
      back.addEventListener('click', (e) => {
        e.stopPropagation();
        free(0);
        place();
      });
      player.stage.insertBefore(back, box.nextSibling);
    }
    trackKey = '';
    const rowOf = (e) => {
      const el = e.target.closest && e.target.closest('.fl-row');
      return el ? rows[+el.dataset.n] : null;
    };
    // Pointed at, the lines are all sharp. (Not when they only went by under a pointer that lies still.)
    let mouse = '';
    let away = null;
    inner.addEventListener('mousemove', (e) => {
      const m = e.screenX + ',' + e.screenY;
      if (mouse && m !== mouse) {
        clearTimeout(away);
        away = null;
        box.classList.add('point');
      }
      mouse = m;
    });
    const mine = box;
    inner.addEventListener('mouseleave', () => {
      clearTimeout(away);
      away = setTimeout(() => mine.classList.remove('point'), 400);
    });
    inner.addEventListener('mousedown', (e) => e.stopPropagation());
    inner.addEventListener('click', (e) => {
      const r = rowOf(e);
      if (!r || !(LOOK || e.target.closest('.fl-tx'))) return;
      e.stopPropagation();
      // Here a word is a word in every line, and the rest of the line goes there in the song.
      if (LOOK && e.target.closest('.w, .xp')) return player.onWordClick(e);
      if (LOOK && r.el.classList.contains('cur') && !freeUntil) return;
      // A word of the line being sung: look it up. Any other line: go there in the song.
      if (!LOOK && r.el.classList.contains('cur')) return player.onWordClick(e);
      free(0);
      if (LOOK) place();
      player.panelAction('seek', { dataset: { i: String(r.i) } });
    });
    // Hovering the line being sung is hovering the subtitles: lookups, and the pause if it is on.
    let over = null;
    inner.addEventListener('mouseover', (e) => {
      const r = rowOf(e);
      const tx = r && r.el.classList.contains('cur') ? e.target.closest('.fl-tx') : null;
      if (tx && over !== tx) {
        if (LOOK && LOOK.resting(e)) return; // the lines went by under a pointer that lies still
        over = tx;
        player.onSubsEnter();
      } else if (!tx && over) leave();
      if (tx) player.onWordHover(e);
    });
    const leave = () => {
      if (!over) return;
      over = null;
      player.onSubsLeave();
    };
    inner.addEventListener('mouseout', (e) => {
      const to = e.relatedTarget;
      if (over && !(to && over.contains(to))) leave();
    });
  }

  function fill(player, p) {
    const key = p ? p.id + ':' + p.rev + ':' + p.cues.length : '';
    if (key === trackKey) return;
    trackKey = key;
    at = -2;
    said = -2;
    // (the same song's lines again, with translations or better times: a place scrolled to stays)
    if (!(LOOK && freeUntil && p && p.id === trackId)) {
      offset = 0;
      free(0);
    }
    trackId = p ? p.id : '';
    settle();
    inner.textContent = '';
    rows = [];
    lit = [];
    gap = null;
    if (!p) return;
    const rtl = SL.langInfo(p.lang).rtl;
    p.cues.forEach((c, i) => {
      if (!player.cueText(c).trim()) return;
      const el = document.createElement('div');
      el.className = 'fl-row' + (c.side === 'r' ? ' r' : '');
      el.dataset.n = rows.length;
      el.setAttribute('role', 'listitem');
      el.tabIndex = -1;
      el.innerHTML = `<div class="fl-tx"><div class="fl-p" dir="${rtl ? 'rtl' : 'auto'}" lang="${esc(p.lang)}"></div><div class="fl-r"></div><div class="fl-s"></div></div>`;
      inner.appendChild(el);
      rows.push({ el, i, cue: c, p: el.querySelector('.fl-p'), r: el.querySelector('.fl-r'), s: el.querySelector('.fl-s'), html: null, tr: null });
    });
    box.classList.toggle('rtl', !!rtl);
    box.classList.toggle('two', p.cues.some((c) => c.side === 'r'));
  }

  // Words of every line (with their colours); the line being sung as the player draws it, with
  // readings, word translations and the rest.
  function words(player, p, cur) {
    const color = player.colorable();
    const alone = cur.length === 1 ? cur[0] : -1;
    for (const r of rows) {
      const cue = p.cues[r.i];
      if (!cue) continue;
      let html = '';
      if (r.i === alone) html = player.pEl.innerHTML;
      if (!html) {
        player.tokens(cue, p.lang).forEach((tk, ti) => {
          html += tk.w ? `<span class="w ${color ? SL.statusClass(tk.k) : ''}" data-c="${r.i}" data-t="${ti}">${esc(tk.t)}</span>` : esc(tk.t).replace(/\n/g, ' ');
        });
      }
      if (html !== r.html) {
        r.p.innerHTML = r.html = html;
        r.units = null;
      }
      const tr = player.translationFor(cue) || (r.i === alone ? player.sEl.textContent : '');
      if (tr !== r.tr) r.s.textContent = r.tr = tr;
      const ro = r.i === alone ? player.rEl.textContent : '';
      if (r.r.textContent !== ro) r.r.textContent = ro;
    }
  }

  function stand(player, p, jump, from) {
    const cur = player.curIdx;
    const k = standing(p.cues, cur, player.time());
    const rest = cur.length ? null : pause(p.cues, player.time());
    const turned = (rest && rest.next) !== (gap && gap.next);
    gap = rest;
    if (gap) {
      const next = rows.find((r) => r.i >= gap.next);
      if (next && next.el.previousSibling !== dots) inner.insertBefore(dots, next.el);
      if (!next) gap = null;
    }
    if (!gap && dots.isConnected) {
      if (dots._row.g) dots._row.g.a.cancel();
      dots._row.g = null;
      dots.remove();
    }
    const now = cur.length ? cur : k >= 0 ? [k] : [];
    let n = rows.findIndex((r) => r.i >= k);
    if (n < 0) n = rows.length - 1;
    lit = rows.filter((r) => now.includes(r.i));
    painted = NaN;
    rows.forEach((r, m) => {
      const on = now.includes(r.i);
      // (left in the middle: no flash of the words not sung yet)
      const cut = !on && r.el.classList.contains('fill');
      r.el.classList.toggle('cut', cut);
      if (cut) r.el.classList.remove('fill');
      r.el.classList.toggle('cur', on);
      r.el.classList.toggle('over', on && !!gap); // sung, and a long pause since
      r.el.classList.toggle('soft', Math.abs(m - n) > 1 && Math.abs(m - n) < 15);
      if (on) r.el.setAttribute('aria-current', 'true');
      else r.el.removeAttribute('aria-current');
      r.el.tabIndex = m === n ? 0 : -1; // Tab comes into the lyrics on the line being sung
      r.el.style.setProperty('--far', String(Math.min(4, Math.abs(m - n))));
    });
    const moved = k !== at || turned;
    at = k;
    // VoiceOver reads the new line (and its translation), once.
    const sung = now.length ? rows.find((r) => r.i === now[0]) : null;
    if (live && sung && said !== sung.i && document.visibilityState !== 'hidden') {
      said = sung.i;
      live.textContent = [sung.p.textContent, sung.tr].filter(Boolean).join('. ');
    }
    if (!rows[n] || (freeUntil && !jump)) return;
    if (moved || jump) scrollTo(goal(), jump, from);
  }

  function target(n, el = rows[n].el) {
    const h = box.clientHeight;
    // A line of many rows begins below the faded edge, or its first words could not be read.
    const top = Math.max(h * AT - el.offsetHeight / 2, h * 0.11 - (size ? size.fs * 0.35 : 0));
    return top - el.offsetTop;
  }

  /** The line it stands at, among the rows. */
  function here() {
    const n = rows.findIndex((r) => r.i >= at);
    return n < 0 ? rows.length - 1 : n;
  }
  /** Where the lines belong: the one being sung in its place, or the dots of a pause. */
  const goal = () => (gap && dots.isConnected ? target(0, dots) : target(here()));

  /** from: where the lines were (places), when they have changed since. */
  function scrollTo(y, jump, from) {
    y = Math.round(y);
    if (jump || still() || !rows[0].el.animate || document.visibilityState === 'hidden') { // a covered window's rides stand still
      if (y !== offset || from) settle();
      offset = y;
      inner.style.transform = `translateY(${y}px)`;
      return;
    }
    from = from || places();
    offset = y;
    inner.style.transform = `translateY(${y}px)`;
    glide(from, here());
  }

  // Scrolled by hand: the lines are all clear, and go back to the song after a while. Not under an open
  // word card, which belongs to a word where it is.
  function free(ms) {
    clearTimeout(freeTimer);
    freeUntil = ms ? performance.now() + ms : 0;
    if (box) box.classList.toggle('free', !!ms);
    if (back) back.hidden = !ms;
    if (!ms) return;
    const over = () => {
      if (SL.Card && SL.Card.isOpen && SL.Card.isOpen()) return (freeTimer = setTimeout(over, 1500));
      free(0);
      place();
    };
    freeTimer = setTimeout(over, ms);
  }

  function keep() {
    kept = null;
    rows.forEach((r, n) => {
      const d = offset - target(n);
      if (!kept || Math.abs(d) < Math.abs(kept.d)) kept = { n, d };
    });
  }

  /** The line back in its place (the window changed size, the type did, a scroll ended). */
  function place(jump) {
    const p = owner && owner.primary();
    if (!on || !box || box.hidden || !p || !rows.length) return;
    if (!freeUntil) scrollTo(goal(), jump);
    else if (LOOK && kept && rows[kept.n]) scrollTo(Math.max(target(rows.length - 1), Math.min(target(0), target(kept.n) + kept.d)), true);
  }

  function sync(player, force) {
    if (!on) return;
    build(player);
    // Dictation and shadowing work on the single line, with their own fields under it.
    const busy = !!(player.dict || player.shadow);
    const p = player.primary();
    const show = !busy && !!p && !p.live;
    player.stage.classList.toggle('flowing', show);
    box.hidden = !show;
    if (!show) {
      if (back) back.hidden = true;
      return;
    }
    if (back) back.hidden = !freeUntil;
    const fresh = trackKey;
    fill(player, p);
    const jump = fresh !== trackKey && !freeUntil;
    const key = player.curIdx.join(',') + '|' + standing(p.cues, player.curIdx, player.time()) + '|' + (player.curIdx.length ? '' : (pause(p.cues, player.time()) || { next: '' }).next);
    if (!force && fresh === trackKey && key === box._key) return;
    box._key = key;
    const h = inner.offsetHeight;
    const from = jump || freeUntil ? null : places();
    const y = offset;
    words(player, p, player.curIdx);
    stand(player, p, jump, from);
    if (jump || inner.offsetHeight === h) return;
    // Translations or readings came in: hold the line, the others make room.
    if (freeUntil) place(true);
    else if (offset === y && rows.length) scrollTo(goal(), false, from);
  }

  const render = SL.Player.prototype.render;
  SL.Player.prototype.render = function (force) {
    const before = this.lastKey + '|' + this._lastSec;
    const r = render.call(this, force);
    if (this === SL.player || !SL.player) {
      try {
        sync(this, force || before !== this.lastKey + '|' + this._lastSec);
        if (owner === this) run();
      } catch (e) {
        console.error('Subling flow', e);
      }
    }
    return r;
  };

  document.addEventListener(
    'wheel',
    (e) => {
      if (!on || !box || box.hidden || !rows.length) return;
      const b = box.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) return;
      // Not over Subling's card, menus or lists.
      const path = e.composedPath ? e.composedPath() : [];
      const top = SL.root().elementFromPoint ? SL.root().elementFromPoint(e.clientX, e.clientY) : path[0];
      if (top && SL.isOurs(top) && top !== SL.hostEl() && !box.contains(top) && top !== back) return;
      settle();
      free(FREE_MS);
      const max = target(0);
      const min = target(rows.length - 1);
      offset = Math.max(min, Math.min(max, offset - e.deltaY * (e.deltaMode ? 30 : 1)));
      inner.style.transform = `translateY(${Math.round(offset)}px)`;
      if (LOOK) {
        keep();
        // Scrolled back to the line being sung: it goes along again.
        if (Math.abs(offset - goal()) < 12) free(0);
      }
    },
    { passive: true, capture: true }
  );

  // The keyboard in the lyrics: Tab into them, ↑ ↓ from line to line (Home, End), Return or Space
  // to go there in the song, Escape to leave. Ahead of the player's own keys (50), behind the card (100).
  // Only while a line has the focus from the keyboard: clicked lines keep the player's keys.
  document.addEventListener('keydown', (e) => e.key === 'Tab' && keysUsed(true), true);
  document.addEventListener('mousedown', () => keysUsed(false), true);
  function keysUsed(on) {
    byKeys = on;
    if (box) box.classList.toggle('keys', on);
  }
  function focused() {
    if (!on || !box || box.hidden || !byKeys) return -1;
    const a = box.getRootNode().activeElement;
    return a && a.classList && a.classList.contains('fl-row') && box.contains(a) ? +a.dataset.n : -1;
  }
  function focusRow(n) {
    const r = rows[Math.max(0, Math.min(rows.length - 1, n))];
    if (!r) return;
    r.el.focus({ preventScroll: true });
    free(FREE_MS * 2);
    scrollTo(target(+r.el.dataset.n));
  }
  if (SL.keys) {
    SL.keys.add((e) => {
      const n = focused();
      if (n < 0 || e.metaKey || e.ctrlKey || e.altKey) return false;
      switch (e.key) {
        case 'ArrowDown': return focusRow(n + 1), true;
        case 'ArrowUp': return focusRow(n - 1), true;
        case 'Home': return focusRow(0), true;
        case 'End': return focusRow(rows.length - 1), true;
        case 'Enter':
        case ' ':
          free(0);
          owner.panelAction('seek', { dataset: { i: String(rows[n].i) } });
          return true;
        case 'Escape':
          rows[n].el.blur();
          free(0);
          place();
          return true;
        default: return false;
      }
    }, 60);
  }

  document.addEventListener('visibilitychange', () => owner && !owner.destroyed && (sync(owner, true), place(true)));

  SL.Flow = {
    /** Turns the view on (w: its width, fs: its type size) or off. */
    set(o) {
      const was = on;
      on = !!o;
      if (o) size = o;
      const pl = SL.player;
      if (!on) {
        if (box) box.hidden = true;
        if (back) back.hidden = true;
        if (owner && owner.stage) owner.stage.classList.remove('flowing');
        return;
      }
      if (!pl) return;
      build(pl);
      fit();
      if (!was) box._key = null;
      sync(pl, true);
      place(true);
    },
    /** The line being sung, as drawn here (null when the player's own line shows). */
    line: () => (on && box && !box.hidden ? box.querySelector('.fl-row.cur .fl-tx') : null),
    /** The word under the pointer. */
    word: () => (on && box && !box.hidden ? box.querySelector('.w:hover') : null),
    _standing: standing, // for tests
    _knots: knots,
    _charAt: charAt,
    _gap: pause,
    _rest: (ms) => spring(1, 0, ms)[0],
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
