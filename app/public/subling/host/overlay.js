/* Subling's overlay over Harbor's player: keeps its line and bar clear of Harbor's controls and
 * tells Harbor what it shows. Runs after mac/mpv-glue.js and before content/main.js. */
(function (g) {
  "use strict";
  const SL = g.SL;
  if (!SL || !g.__slMpv) return;

  // An empty box where Harbor's bottom bar is: Subling measures it like any site's controls.
  const bar = document.createElement("div");
  bar.id = "harbor-bottom";
  bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;height:0;pointer-events:none;opacity:0";
  document.body.appendChild(bar);
  const site = SL.sites && SL.sites.SITES && SL.sites.SITES.find((s) => s.id === "mpv");
  if (site) site.bottom = ["#harbor-bottom"];

  // A finger is wider than a mouse: the line and its handle take touches a little way around them.
  const SHEET =
    ".sl-subs{touch-action:none}" +
    "@media (pointer:coarse){.sl-subs:not(.empty)::before{content:'';position:absolute;inset:-12px -16px;z-index:-1}" +
    ".sl-grip::after{content:'';position:absolute;inset:-10px -6px -10px -12px}}" +
    ".sl-top{top:calc(10px + var(--harbor-top,0px)) !important;transition:top .2s ease-out}" +
    ".sl-corner{top:calc(10px + var(--harbor-top,0px)) !important}";
  let styled = null;
  function style() {
    const root = SL.hostEl && SL.hostEl() ? SL.root() : null;
    if (!root || root === styled) return;
    styled = root;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(SHEET);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }

  const chrome = { shown: false, top: 0, bottom: 0 };
  function apply() {
    bar.style.height = chrome.bottom + "px";
    bar.style.opacity = chrome.shown ? "1" : "0";
    const host = SL.hostEl && SL.hostEl();
    if (host) host.style.setProperty("--harbor-top", (chrome.shown ? chrome.top : 0) + "px");
    const p = SL.player;
    if (!p) return;
    const now = performance.now();
    p.awakeUntil = chrome.shown ? Math.max(p.awakeUntil || 0, now + 700) : Math.min(p.awakeUntil || 0, now + 200);
    p._sbAt = 0; // measure the controls again now
    try {
      p.updateChrome();
    } catch {}
  }

  // An audiobook has no subtitle track to pick, so the tip about it stays away. Its id is the one
  // src/lib/own-servers/audiobook-playback.ts gives it.
  const tip = SL.siteHint;
  const audiobook = () => (new URLSearchParams(location.search).get("m") || "").startsWith("local:own:");
  Object.defineProperty(SL, "siteHint", {
    configurable: true,
    get: () => (state) => (audiobook() ? "" : tip(state)),
    set() {},
  });

  // ---------------------------------------------------------------- subtitles made from the sound
  // made.js asks an offscreen page that Chrome has. Here the Mac listens instead, at the stream
  // itself (src/lib/subling/made.ts), so the video's own sound is never tapped.
  const host = g.parent !== g && g.parent.__sublingHost;
  let make = () => false;
  const Made = SL.Made;
  if (host && Made) {
    Made.can = false;
    host.made.available().then((yes) => (Made.can = yes), () => {});
    Made.ENGINE_NAME.mac = "this Mac";

    const send = SL.send;
    SL.send = (type, data) => (type === "ears.open" ? Promise.resolve({ ok: true }) : send.call(SL, type, data));

    let asked = false;
    /** Words come with the video's own times, and nothing is tapped. */
    const ownTimes = (run, edge) => {
      run.clock.mark(0, 0, 1);
      run.tap = { wake() {}, stop() {}, onLost() {} };
      Object.defineProperty(run, "peak", { get: () => 1, set() {} });
      Object.defineProperty(run, "sent", { get: () => Math.min(run.video.currentTime, edge.until), set() {} });
    };
    const runtime = SL.api.runtime;
    const connect = runtime.connect;
    runtime.connect = (info) => {
      if (!info || info.name !== "subling-ears") return connect.call(runtime, info);
      const listeners = new Set();
      const edge = { until: 0 };
      let stop = null;
      const run = Made.run;
      if (run) ownTimes(run, edge);
      const tell = (m) => {
        if (m.type === "heard") edge.until = m.until;
        else if (m.type === "held") {
          // Live TV held back (src/lib/subling/live-hold.ts): its lines show at their own times.
          if (Made.run === run) Made.hold(m.on ? { now: () => run.video.currentTime, open: true } : null);
        } else if (m.type === "off") setTimeout(() => Made.run === run && end());
        else for (const listener of [...listeners]) listener(m);
      };
      return {
        onMessage: { addListener: (listener) => listeners.add(listener) },
        onDisconnect: { addListener() {} },
        postMessage(m) {
          if (m.type === "start") stop = host.made.listen(m.lang, asked, tell);
        },
        disconnect() {
          listeners.clear();
          if (stop) stop();
          stop = null;
        },
      };
    };

    // Held back, words come before they are said: the line being written waits for its own start too.
    const { open, stop: stopMade } = Made;
    Made.open = function (run, t, raw, o, start) {
      const own = start == null && this.held && raw && o && !(run.open && run.open.sid === run.gen + "." + o.sid) ? run.clock.video(o.start) : start;
      return open.call(this, run, t, raw, o, own);
    };
    Made.stop = function () {
      this.held = null;
      return stopMade.call(this);
    };
    /** Not the person's doing. */
    let quiet = false;
    function end() {
      quiet = true;
      try {
        SL.makeSubs.stop();
      } finally {
        quiet = false;
      }
    }
    make = (on, auto, lang) => {
      const MS = SL.makeSubs;
      if (!MS) return false;
      if (!on) return end(), true;
      if (!MS.can()) return false;
      // This tab goes over to the channel's language. It doesn't count as one being learned.
      if (lang && !SL.sameLang(lang, SL.S.targetLang) && SL.setTabLang(lang)) SL.player.onTracks();
      if (!lang || SL.sameLang(lang, SL.S.targetLang)) MS.start(auto);
      else ownLanguage(lang, auto);
      return !!Made.run;
    };
    /** A channel in the person's own language: just its subtitles, nothing to learn or translate. */
    let own = null;
    function ownLanguage(lang, auto) {
      const p = SL.player;
      const key = SL.pageKey();
      asked = !auto;
      Made.start({
        video: p.video,
        key,
        lang: SL.normLang(lang),
        vod: "",
        onTrack(t) {
          if (SL.player !== p || SL.pageKey() !== key) return;
          p.userPrimary = t.id;
          p.onTracks();
        },
      });
      own = Made.run;
    }
    const isOwn = () => !!own && Made.run === own;

    // main.js comes after this file.
    let patched = false;
    g.addEventListener("load", patch);
    function patch() {
      const MS = SL.makeSubs;
      if (patched || !MS) return;
      patched = true;
      const { start, offer, stop, tick } = MS;
      // It would go back to the language being learned.
      MS.tick = function () {
        if (!isOwn()) return tick.call(this);
        if (SL.pageKey() !== own.key) Made.stop();
      };
      const { checkNoTarget } = SL.Player.prototype;
      SL.Player.prototype.checkNoTarget = function () {
        return isOwn() ? "" : checkNoTarget.call(this);
      };
      MS.stop = function () {
        if (!quiet) host.made.stopped();
        return stop.call(this);
      };
      MS.start = function (auto, lang) {
        asked = !auto;
        return start.call(this, auto, lang);
      };
      MS.offer = function () {
        if (host.made.offers()) offer.call(this);
      };
      const rows = SL.Player.prototype.madeRows;
      SL.Player.prototype.madeRows = function () {
        return rows.call(this).replace(" on " + location.hostname.replace(/^www\./, "") + " has none", " in Pier has none");
      };
    }
  }

  // ---------------------------------------------------------------- where each word was met
  // Subling counts a line the first time it shows. Pier keeps where that was (src/lib/subling/met.ts).
  if (host && host.met) {
    g.addEventListener("load", () => {
      const proto = SL.Player && SL.Player.prototype;
      const count = proto && proto.actCount;
      if (!count) return;
      proto.actCount = function (p, idx) {
        const seen = this.actSeen;
        const fresh = seen
          ? idx.map((i) => p.cues[i]).filter((c) => c && !c.draft && !seen.has(c))
          : [];
        const result = count.call(this, p, idx);
        // Its own mistakes stay its own: the lines go on without it.
        try {
          if (!SL.sameLang(p.lang, SL.S.nativeLang)) for (const c of fresh) this.pierMet(c, p.lang);
        } catch {}
        return result;
      };
      proto.pierMet = function (c, lang) {
        if (!this.actAllowed()) return;
        const words = this.tokens(c, lang).filter((k) => k.w && k.k && k.k.length <= 60);
        const text = this.cueText(c)
          .replace(/\s*\n\s*/g, " ")
          .trim();
        if (words.length)
          host.met({
            lang: SL.normLang(lang),
            text,
            pos: this.video.currentTime,
            words: words.map((k) => [k.k, k.t]),
          });
      };
    });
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

  g.__slHarbor = {
    chrome(next) {
      Object.assign(chrome, next);
      style();
      lineRow();
      apply();
    },
    /** A key pressed while Harbor has the keyboard. Subling's own listener takes only real ones. */
    key(e) {
      const p = SL.player;
      if (e.key === "Escape" && SL.Card && SL.Card.isOpen()) return SL.Card.close(), true;
      return !!p && (p.onEscKey(e) || p.onKey(e));
    },
    /** Its few keys that come before Harbor's own: the line's, and 1 to 4 over a word. */
    wants(e) {
      const p = SL.player;
      const track = p && p.primary ? p.primary() : null;
      if (!track || !track.cues.length || !SL.S || SL.S.enabled === false) return false;
      if (/^[1-4]$/.test(e.key) && !e.shiftKey && !e.altKey) return !!p.hoveredWord();
      const { keyPrev, keyReplay, keyNext, keyAddLine, keyBookmark } = SL.S;
      return [keyPrev, keyReplay, keyNext, keyAddLine, keyBookmark].some((spec) => spec && SL.keyMatch(e, spec));
    },
    make: (on, auto, lang) => make(on, auto, lang),
    /** Asked a few times a second. */
    status() {
      style();
      lineRow();
      const p = SL.player;
      if (p && chrome.shown) p.awakeUntil = Math.max(p.awakeUntil || 0, performance.now() + 700);
      const S = SL.S || {};
      const line = p && p.primary ? p.primary() : null;
      const card = !!(SL.Card && SL.Card.isOpen && SL.Card.isOpen());
      return {
        showing: !!line && S.enabled !== false && S.showSubtitles !== false,
        open: card || !!(p && (p.pop || p.sheetOpen)),
        panel: !!(p && p.panelOpen),
        learning: S.targetLang || "",
        native: S.nativeLang || "",
      };
    },
  };
})(globalThis);
