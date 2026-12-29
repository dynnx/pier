import Foundation

/// Harbor's own content script for Subling's overlay page, run after Subling's scripts (the vendored
/// `mac/mpv-glue.js` already makes the page's `<video>` follow mpv). It adds what a phone needs:
///
/// - a phone viewport for the overlay page (it was written for the Mac);
/// - where Subling's touchable parts are, so `SublingPassthroughView` lets every other touch
///   through to Harbor's own gestures and controls;
/// - room for Harbor's controls: the line moves above the bottom bar and Subling's bar sits under
///   the top bar while they show, and Subling's bar wakes and sleeps with them.
///
/// Page → app: `webkit.messageHandlers.harbor.postMessage({ op: 'hit' | 'langs', … })`.
/// App → page: `__slHarbor.chrome({ shown, top, bottom, locked })`, `__slHarbor.status()`.
enum SublingHarborScript {
    static let source = #"""
(function (g) {
  'use strict';
  const SL = g.SL;
  const H = g.webkit && g.webkit.messageHandlers && g.webkit.messageHandlers.harbor;
  if (!SL || !H || g.__slHarbor) return;
  // The overlay's stand-in video is not something to read out or land on.
  const hideStandIn = () => { const v = g.document && g.document.getElementById('mpv'); if (v) { v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1; } };
  hideStandIn();
  if (g.document) g.document.addEventListener('DOMContentLoaded', hideStandIn);
  const post = (op, data) => {
    try {
      H.postMessage(Object.assign({ op }, data || {}));
    } catch {}
  };

  // ---------------------------------------------------------------- a phone-sized page
  function viewport() {
    if (!document.head || document.querySelector('meta[name=viewport]')) return;
    const m = document.createElement('meta');
    m.name = 'viewport';
    m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
    document.head.appendChild(m);
    const st = document.createElement('style');
    st.textContent = 'html,body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}' +
      '#harbor-bottom{position:fixed;left:0;right:0;bottom:0;height:0;pointer-events:none;opacity:0}';
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------- Harbor's controls
  // An empty box where Harbor's bottom bar is: Subling measures it like any site's controls
  // (player.js siteBottom) and moves the line above it while it shows.
  let ctl = null;
  const chrome = { shown: false, top: 0, bottom: 0, locked: false };
  function ctlBox() {
    if (ctl && ctl.isConnected) return ctl;
    if (!document.body) return null;
    ctl = document.createElement('div');
    ctl.id = 'harbor-bottom';
    document.body.appendChild(ctl);
    return ctl;
  }
  const site = SL.sites && SL.sites.SITES && SL.sites.SITES.find((s) => s.id === 'mpv');
  if (site) site.bottom = ['#harbor-bottom'];

  // A finger is wider than a pointer: the line takes touches a little way around it too, and a drag
  // that starts on it is never a scroll.
  const PAD_X = 16;
  const PAD_Y = 12;
  const SHEET = '.sl-subs{touch-action:none}' +
    `.sl-subs:not(.empty)::before{content:"";position:absolute;inset:-${PAD_Y}px -${PAD_X}px;z-index:-1}` +
    '.sl-grip::after{content:"";position:absolute;inset:-10px -6px -10px -12px}' +
    '.sl-top{top:calc(10px + var(--harbor-top,0px)) !important;transition:top .2s ease-out}' +
    '.sl-corner{top:calc(10px + var(--harbor-top,0px)) !important}' +
    '@media (orientation:landscape){.sl-card:not(.editing),.sl-sheet,.sl-panel{padding-right:env(safe-area-inset-right,0px) !important}}';
  let sheetRoot = null;
  function addSheet() {
    const host = SL.hostEl && SL.hostEl();
    if (!host) return;
    const root = SL.root();
    if (!root || root === sheetRoot) return;
    sheetRoot = root;
    try {
      const s = new CSSStyleSheet();
      s.replaceSync(SHEET);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, s];
    } catch {
      const el = document.createElement('style');
      el.textContent = SHEET;
      root.appendChild(el);
    }
  }

  // Subling's bar hangs from the top of the picture: under Harbor's top bar while that shows.
  let lastTop = -1;
  function applyTop() {
    const host = SL.hostEl && SL.hostEl();
    const p = SL.player;
    if (!host || !p || !p.video) return;
    let top = 0;
    try {
      const r = p.video.getBoundingClientRect();
      top = Math.round(Math.max(0, (chrome.shown ? chrome.top : chrome.safeTop || 0) - r.top));
    } catch {}
    if (top === lastTop && host.style.getPropertyValue('--harbor-top')) return;
    lastTop = top;
    host.style.setProperty('--harbor-top', top + 'px');
  }

  function applyChrome() {
    const box = ctlBox();
    if (box) {
      box.style.height = Math.max(0, chrome.bottom) + 'px';
      box.style.opacity = chrome.shown ? '1' : '0';
    }
    const p = SL.player;
    applyTop();
    if (p) {
      const now = performance.now();
      if (chrome.shown) p.awakeUntil = Math.max(p.awakeUntil || 0, now + 700);
      else if (!wasShown) { /* nothing */ } else p.awakeUntil = Math.min(p.awakeUntil || 0, now + 200);
      p._sbAt = 0; // measure the controls again now
      try {
        p.updateChrome();
      } catch {}
    }
    wasShown = chrome.shown;
  }
  let wasShown = false;

  // ---------------------------------------------------------------- where Subling can be touched
  function modal() {
    const p = SL.player;
    try {
      if (SL.Card && SL.Card.isOpen && SL.Card.isOpen()) return true;
    } catch {}
    return !!(p && (p.pop || p.sheetOpen || p.panelOpen));
  }
  const whole = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  // The line's handle and buttons (save, loop …) hang beside or above it, outside its own box.
  // Without them a drag on the handle went to the player and skipped the video.
  let line = [];
  let lineAt = 0;
  function lineRects(el, r) {
    const list = [[Math.round(r.left) - PAD_X, Math.round(r.top) - PAD_Y, Math.round(r.width) + PAD_X * 2, Math.round(r.height) + PAD_Y * 2]];
    for (const part of el.querySelectorAll('.sl-grip, button, input, select, textarea')) {
      const b = part.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) continue;
      if (b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom) continue;
      if (part.checkVisibility && !part.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const grip = part.classList.contains('sl-grip');
      list.push(grip ? [Math.round(b.left) - 12, Math.round(b.top) - 10, Math.round(b.width) + 18, Math.round(b.height) + 20] : whole(b));
    }
    line = list;
    lineAt = performance.now();
    return list;
  }
  function rects() {
    const out = [];
    let lineShown = false;
    const host = SL.hostEl && SL.hostEl();
    if (!host) return out;
    const root = SL.root();
    const walk = (el, depth) => {
      if (el.nodeType !== 1 || el.tagName === 'STYLE' || el.hidden) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return;
      if (cs.pointerEvents !== 'none') {
        const r = el.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) {
          if (el.classList.contains('sl-subs')) {
            lineShown = true;
            out.push(...lineRects(el, r));
          } else out.push(whole(r));
        }
        return;
      }
      if (depth < 8) for (const c of el.children) walk(c, depth + 1);
    };
    for (const c of root.children) walk(c, 0);
    // A finger that reaches for a line just as it goes shouldn't skip the video either.
    if (!lineShown && performance.now() - lineAt < 700) out.push(...line);
    return out;
  }
  let lastHit = '';
  function report() {
    let list = [];
    let m = false;
    try {
      list = chrome.locked ? [] : rects();
      m = !chrome.locked && modal();
    } catch {}
    const key = JSON.stringify(list) + m;
    if (key === lastHit) return;
    lastHit = key;
    post('hit', { rects: list, modal: m });
  }
  let lastLangs = '';
  function langs() {
    const S = SL.S;
    if (!S || !S.targetLang) return;
    const key = S.targetLang + '|' + (S.nativeLang || '');
    if (key === lastLangs) return;
    lastLangs = key;
    post('langs', { target: S.targetLang, native: S.nativeLang || '' });
  }

  // ---------------------------------------------------------------- the line's buttons
  // Subling puts each of the line's buttons (save, loop, replay, dictation, shadowing, correct) at a
  // fixed place of its own: beside the line, or on a phone or a narrow player above the line's
  // right end. A hidden button left a hole, and on a short line the buttons floated up and left of
  // it, next to the handle. Here they share one row that closes up: beside the line's end, vertically
  // centred on its first row, or just above its end when the screen has no room beside it.
  // The same code is in apple/iOS/Harbor/Subling/SublingHarborScript.swift and
  // app/public/subling/host/overlay.js.
  const ROW_SHEET =
    ".pier-acts{position:absolute;left:100%;top:calc(.81em - 14px);width:max-content;height:28px;padding:0 0 0 8px;display:flex;align-items:center;gap:8px;font-size:inherit;line-height:1}" +
    ".pier-acts>button{position:static;height:28px !important;padding:0 !important}" +
    ".pier-acts.above{top:auto;bottom:100%;height:auto;padding:0 0 6px 8px}" +
    ".sound .pier-acts{display:none}";
  const ROW_BUTTONS = [".sl-bm", ".sl-lp", ".sl-rp", ".sl-dt", ".sl-sh", ".sl-fx"].map((c) => ":scope>" + c).join(",");
  const row = { subs: null, el: null, seen: null };
  function fitRow() {
    const { subs, el } = row;
    if (!subs || !el || !subs.isConnected) return;
    const w = el.offsetWidth;
    if (w <= 8) return;
    const stage = subs.closest(".sl-stage") || subs.parentNode;
    const s = subs.getBoundingClientRect();
    const b = stage.getBoundingClientRect();
    const left = Math.max(b.left, 0);
    const right = Math.min(b.right, g.innerWidth || b.right);
    const above = s.right + w > right - 4;
    el.classList.toggle("above", above);
    // Above: over the line's end, or over its middle when the row is wider than the line.
    let x = "";
    if (above) {
      const buttons = w - 8;
      const at = buttons <= s.width ? s.right - buttons : s.left + (s.width - buttons) / 2;
      x = Math.round(Math.max(left + 4, Math.min(right - 4 - buttons, at)) - s.left - 8) + "px";
    }
    if (el.style.left !== x) el.style.left = x;
  }
  function lineRow() {
    const root = SL.root && SL.hostEl && SL.hostEl() ? SL.root() : null;
    if (root && !root.__pierActs) {
      root.__pierActs = true;
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(ROW_SHEET);
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      } catch {
        const st = document.createElement("style");
        st.textContent = ROW_SHEET;
        root.appendChild(st);
      }
    }
    const p = SL.player;
    const subs = p && p.subsEl;
    if (!subs) return;
    if (subs === row.subs) return fitRow();
    const buttons = [...subs.querySelectorAll(ROW_BUTTONS)];
    if (!buttons.length) return;
    const el = document.createElement("div");
    el.className = "pier-acts";
    subs.insertBefore(el, buttons[0]);
    for (const button of buttons) el.appendChild(button);
    if (row.seen) row.seen.disconnect();
    row.subs = subs;
    row.el = el;
    row.seen = typeof ResizeObserver === "function" ? new ResizeObserver(fitRow) : null;
    if (row.seen) for (const box of [subs, el, subs.closest(".sl-stage")]) if (box) row.seen.observe(box);
    fitRow();
  }

  function tick() {
    viewport();
    addSheet();
    lineRow();
    applyTop();
    if (ctl === null && chrome.bottom) applyChrome();
    const p = SL.player;
    if (p && chrome.shown) p.awakeUntil = Math.max(p.awakeUntil || 0, performance.now() + 700);
    langs();
    report();
  }
  setInterval(tick, 160);
  for (const type of ['pointerup', 'click', 'touchend']) {
    g.addEventListener(type, () => {
      setTimeout(report, 0);
      setTimeout(report, 90);
    }, { capture: true, passive: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick, { once: true });
  else tick();

  Object.defineProperty(g, '__slHarbor', {
    value: {
      chrome(m) {
        Object.assign(chrome, m || {});
        applyChrome();
        report();
        return true;
      },
      /** What the overlay shows, for Harbor's debug driver. */
      status() {
        const p = SL.player;
        const text = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '');
        const pr = p && p.primary ? p.primary() : null;
        return {
          player: !!p,
          time: p && p.video ? +(+p.video.currentTime).toFixed(2) : null,
          paused: p && p.video ? p.video.paused : null,
          primary: p && p.subsEl ? text(p.subsEl.querySelector('.sl-primary')) : '',
          secondary: p && p.subsEl ? text(p.subsEl.querySelector('.sl-secondary')) : '',
          track: pr ? { id: pr.id, lang: pr.lang, label: pr.label, lines: pr.cues.length } : null,
          tracks: SL.Tracks ? SL.Tracks.list().map((t) => ({ id: t.id, lang: t.lang, label: t.label, lines: t.cues.length })) : [],
          target: SL.S && SL.S.targetLang,
          native: SL.S && SL.S.nativeLang,
          card: !!(SL.Card && SL.Card.isOpen && SL.Card.isOpen()),
          barOn: !!(p && p._barOn),
          rects: rects(),
          modal: modal(),
          view: [g.innerWidth, g.innerHeight],
        };
      },
      /** For Harbor's debug driver: a press on the n-th element matching `sel` inside Subling's
       *  overlay (or at a point, with sel "@x,y"), with the events a finger makes. Answers where it pressed. */
      press(sel, n) {
        const root = SL.root();
        let el = null;
        let x = 0;
        let y = 0;
        if (sel[0] === '@') {
          [x, y] = sel.slice(1).split(',').map(Number);
          el = root.elementFromPoint(x, y) || document.elementFromPoint(x, y);
        } else {
          el = root.querySelectorAll(sel)[n || 0];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          x = r.left + r.width / 2;
          y = r.top + r.height / 2;
        }
        if (!el) return null;
        const o = { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 7, pointerType: 'touch', isPrimary: true };
        el.dispatchEvent(new PointerEvent('pointerdown', o));
        el.dispatchEvent(new MouseEvent('mousedown', o));
        el.dispatchEvent(new PointerEvent('pointerup', o));
        el.dispatchEvent(new MouseEvent('mouseup', o));
        el.dispatchEvent(new MouseEvent('click', o));
        return { x: Math.round(x), y: Math.round(y), el: (el.tagName || '') + '.' + (el.className || '') };
      },
    },
  });
  // ios/ios-ears.js asks the page's player for the address of its stream; Harbor reads the film's own sound instead
  // (SublingEars.swift), so any address will do.
  // mac/mpv-glue.js gives the stand-in <video> properties of its own once the page is there; this comes after it.
  const address = () => {
    const v = document.getElementById('mpv');
    if (v) Object.defineProperty(v, 'currentSrc', { configurable: true, enumerable: true, get: () => 'https://harbor.invalid/film.m3u8' });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', address, { once: true });
  else address();
})(typeof globalThis !== 'undefined' ? globalThis : self);
"""#
}
