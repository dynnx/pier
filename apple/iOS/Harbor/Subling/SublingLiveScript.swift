import Foundation

/// Subling on a live channel. The vendored pages know live streams of their own (Twitch, Kick), whose sound they tap
/// from the page; here the app reads the channel's sound (SublingChannelEars) and the vendored files stay as they are.
/// Runs after Subling's scripts and does nothing while a film plays.
///
/// - Lines are kept in seconds of the channel's sound, because the picture's own clock may jump at an advert or a
///   reconnect. `place` says how far the two are apart now.
/// - When a line shows is decided as on the Apple TV (`MadeSchedule` in SublingMade.swift): early ones when they are
///   said, late ones from now and long enough to read, the one being said last.
/// - Whatever would go back to a line (replay, loop, dictation, shadowing, the stops of the play modes) isn't offered.
///
/// App → page: `__slLive.set({ on, id, lang, own })`, `__slLive.forget()`, and through `__slEars`
/// `{ type: state | text | gap | place | error }`.
enum SublingLiveScript {
    static let source = #"""
(function (g) {
  'use strict';
  const SL = g.SL;
  const M = SL && SL.Made;
  const P = SL && SL.Player && SL.Player.prototype;
  if (!M || !P || !g.__slEars || g.__slLive) return;

  // on: a channel plays. lang: the language its sound is marked as. own: it has subtitles in the learned language.
  // asked: the learned language it was started for by itself, until it is stopped by hand.
  // add: what makes the picture's time the sound's; null while that isn't known.
  const tv = { on: false, id: '', lang: '', own: false, add: null, played: 0, asked: '' };
  const app = g.webkit && g.webkit.messageHandlers && g.webkit.messageHandlers.ears;
  const tell = (m) => app && app.postMessage(m).catch(() => {});
  const theVideo = () => (SL.player && SL.player.video) || document.getElementById('mpv');
  const now = () => {
    const v = theVideo();
    return tv.add == null || !v ? null : v.currentTime + tv.add;
  };

  // ---------------------------------------------------------------- the lines
  // made.js asks its video what time it is: this one answers with the sound's time.
  const clock = new EventTarget();
  let heard = 0;
  Object.defineProperties(clock, {
    currentTime: { get: () => { const t = now(); return t == null ? heard : t; } },
    paused: { get: () => { const v = theVideo(); return !v || v.paused; } },
    seeking: { get: () => false },
    ended: { get: () => false },
    readyState: { get: () => 0 }, // (whether there is sound at all is the app's to say)
    playbackRate: { get: () => 1 },
    // For ios-ears.js: any address will do, and there is no end to it.
    currentSrc: { get: () => 'https://harbor.invalid/channel.m3u8' },
    duration: { get: () => Infinity },
    buffered: { get: () => ({ length: 0 }) },
  });

  const readTime = (text) => 2.4 + text.length * (/[\u3040-\u9fff\uac00-\ud7af]/.test(text) ? 0.15 : 0.055);
  function onTime(c) {
    c.from = c.start;
    c.until = Math.max(c.end + 0.5, c.start + readTime(c.text) * 0.7);
  }

  const finish = M.finish;
  M.finish = function (run, t, ...rest) {
    finish.call(this, run, t, ...rest);
    const c = run.lastLine;
    if (!run.tv || !c || c.from != null) return;
    onTime(c);
    const at = now();
    if (at == null || at <= c.start + 0.5 || at >= c.end + 30) return;
    // Written after it began: on screen from now, long enough to read. Several at once go one after the other.
    const last = run.late;
    c.late = true;
    c.from = last && last.from > at - 20 ? Math.min(at + 4, Math.max(at, last.from + Math.min(2.4, readTime(last.text) * 0.5))) : at;
    c.until = c.from + readTime(c.text);
    run.late = c;
  };

  // The line being said keeps its own beginning, which can still be ahead of the picture.
  const open = M.open;
  M.open = function (run, t, raw, o, start) {
    return open.call(this, run, t, raw, o, run.tv && o ? run.clock.video(o.start) : start);
  };

  const text = M.text;
  M.text = function (run, m) {
    text.call(this, run, m);
    const t = run.tv && SL.Tracks.get(`made:${run.key}:${run.lang}`);
    if (t) for (const c of t.cues.slice(-40)) if (c.from != null && !c.late) onTime(c);
  };

  // A jump that came before the first words.
  const cutter = M.cutter;
  M.cutter = function (run) {
    cutter.apply(this, arguments);
    for (const at of run.jumps || []) run.lines.breakAt(at);
    run.jumps = null;
  };

  const showing = M.showing;
  M.showing = function (track, t) {
    const run = this.run;
    if (!tv.on) return showing.call(this, track, t);
    const at = now();
    const c = track.cues;
    if (at == null) return [];
    const said = run && run.tv && run.open && c[c.length - 1] === run.open ? run.open : null;
    const n = said ? c.length - 1 : c.length;
    // The newest that has begun, so a line gives way to the next one.
    for (let i = n - 1; i >= 0 && i > n - 200; i--) {
      if (c[i].from == null || c[i].from > at + 0.05 || at >= c[i].until) continue;
      if (!said || said.start > at + 0.5 || !c[i].late || at < c[i].from + readTime(c[i].text) * 0.6) return [i];
      break;
    }
    return said && said.start <= at + 0.5 && at - said.start < 25 ? [n] : [];
  };

  const supported = M.supported;
  M.supported = function () {
    return tv.on || supported.call(this);
  };

  const start = M.start;
  M.start = function (o) {
    if (tv.on) {
      // The sound that is read from here on counts from 0.
      tv.add = null;
      heard = 0;
    }
    const r = start.call(this, o);
    const run = this.run;
    if (tv.on && run) {
      run.tv = true;
      run.clock.mark(0, 0, 1); // its times stay the sound's
      run.tap = { onLost() {}, wake() {}, stop() {} }; // nothing to tap: the app reads the channel
    }
    return r;
  };

  const ears = g.__slEars;
  g.__slEars = (m) => {
    const run = M.run;
    if (!m || !run || !run.tv || !run.port || run.port.id !== m.id || m.type === 'error') return ears(m);
    if (m.type === 'place') {
      tv.add = typeof m.add === 'number' ? m.add : null;
      return SL.player && SL.player.render(true);
    }
    if (m.type === 'gap') return gap(run, m.at);
    if (m.type === 'state') return M.on(run, { type: 'state', phase: m.phase, progress: m.progress, engine: 'phone', settle: 1.2, ahead: false });
    if (m.type === 'text') {
      heard = run.sent = Math.max(run.sent, m.heard);
      M.on(run, { type: 'text', words: m.words, final: m.final, heard: m.heard, loose: true });
    }
  };
  /** No line goes across. at: the clock jumps there within the same stretch of sound; without it another one begins. */
  function gap(run, at) {
    if (typeof at === 'number') return run.lines ? run.lines.breakAt(at) : void (run.jumps = [...(run.jumps || []), at]);
    M.leftOver(run);
    run.draft.reset();
    M.closeOpen(run);
    run.lines = null;
  }

  // ---------------------------------------------------------------- when they are made
  let mine = null;
  function takeOver() {
    const MS = SL.makeSubs;
    if (!MS || MS === mine) return;
    mine = MS;
    const tick = MS.tick;
    MS.tick = function () {
      if (!tv.on) return tick.apply(this, arguments);
      const p = SL.player;
      const run = M.run;
      const key = SL.pageKey();
      const want = SL.normLang(SL.S.targetLang);
      if (run) {
        if (!p || run.key !== key || !run.tv) return M.stop();
        if (run.lang === want) return;
        // Another learned language: whether this channel speaks it is asked first, as at the beginning.
        M.stop();
        this.off = '';
      }
      if (this.off === key && tv.asked && tv.asked !== want) {
        this.off = '';
        if (p && tv.noted) p.note.hidden = true;
      }
      if (!this.can() || this.off === key || !want || p.video.paused || document.hidden) return;
      if (SL.Tracks.list().some((t) => !t.made && t.cues.length && (!t.lang || SL.sameLang(t.lang, want)))) return;
      // The channel's own subtitles come first. A track that stays empty is no reason to go without.
      tv.played += 1.5;
      if (tv.played < (tv.own ? 45 : 3)) return;
      tv.asked = want;
      tv.noted = false;
      this.off = key; // by itself only once; after a stop or a problem it is asked for by hand
      if (!tv.lang || SL.sameLang(tv.lang, want)) return this.start(true);
      tv.noted = true;
      p.sayNote(`This channel’s sound is marked as ${SL.langName(tv.lang) || tv.lang}, not ${SL.langName(want)}.`, 'Listen anyway', () => this.start());
    };
    const halt = MS.stop;
    MS.stop = function () {
      tv.asked = '';
      return halt.apply(this, arguments);
    };
    const begin = MS.start;
    MS.start = function (auto) {
      if (tv.on && !auto) tell({ do: 'hand', id: '' }); // a no to the speech files is over
      return begin.apply(this, arguments);
    };
  }
  setInterval(takeOver, 200);
  takeOver();

  // Until the first line: what happens, instead of "Pick a subtitle track".
  const hint = Object.getOwnPropertyDescriptor(SL, 'siteHint');
  if (hint && hint.get && hint.configurable) {
    Object.defineProperty(SL, 'siteHint', {
      configurable: true,
      get: () => (...a) => {
        const MS = SL.makeSubs;
        if (tv.on && !tv.own && MS && (M.run || MS.off !== SL.pageKey())) return MS.message() || 'Getting ready to listen…';
        return hint.get.call(SL)(...a);
      },
      set() {},
    });
  }

  // ---------------------------------------------------------------- what a channel can't do
  const onAir = P.onAir;
  P.onAir = function () {
    if (!tv.on) return onAir.call(this);
    const p = this.primary();
    return !!(p && p.made);
  };
  const stuck = P.stuck;
  P.stuck = function (p) {
    return tv.on || stuck.call(this, p);
  };
  const no = () => {
    SL.toast('A live channel can’t go back to a line');
    return false;
  };
  for (const name of ['hear', 'airJump', 'jump', 'toggleLoop', 'slowReplay', 'seek', 'rawSeek', 'toggleDictation', 'toggleShadow']) {
    const was = P[name];
    if (was) P[name] = function () { return tv.on ? no() : was.apply(this, arguments); };
  }
  for (const name of ['modeCheck', 'skipCheck']) {
    const was = P[name];
    if (was) P[name] = function () { return tv.on ? undefined : was.apply(this, arguments); };
  }
  // A card gets the picture of now; the vendored way keeps the last minutes of a page's own sound and picture.
  const captureAir = P.captureAir;
  P.captureAir = async function (cue, opts) {
    if (!tv.on) return captureAir.apply(this, arguments);
    const out = {};
    if (opts.image) {
      try { out.image = await this.screenshot(null); } catch (e) { out.imageErr = String((e && e.message) || e); }
    }
    if (opts.audio) {
      try { await SL.mediaHost.audio(0, 0); } catch (e) { out.audioErr = String((e && e.message) || e); }
    }
    return out;
  };

  const SHEET = '.sl-stage.pier-live :is(.sl-lp,.sl-rp,.sl-dt,.sl-sh){display:none !important}';
  function mark() {
    const p = SL.player;
    if (!p || !p.stage) return;
    p.stage.classList.toggle('pier-live', tv.on);
    const root = SL.root && SL.hostEl && SL.hostEl() ? SL.root() : null;
    if (!tv.on || !root || root.__pierLive) return;
    root.__pierLive = true;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(SHEET);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    } catch {
      const el = document.createElement('style');
      el.textContent = SHEET;
      root.appendChild(el);
    }
  }
  setInterval(mark, 300);

  g.__slLive = {
    set(m) {
      const other = !m || !m.on || m.id !== tv.id;
      if (other && M.run) M.stop();
      Object.assign(tv, { on: false, id: '', lang: '', own: false }, m || {});
      if (other) {
        tv.add = null;
        tv.played = 0;
        tv.asked = '';
        heard = 0;
      }
      M.hold(tv.on ? { video: clock, now: () => clock.currentTime } : null);
      mark();
      return true;
    },
    /** The same channel was opened again: its clock may be another one, so the lines read off it are over,
     *  and so is the place of the sound. */
    forget() {
      tv.add = null;
      for (const t of SL.Tracks.list()) if (!t.made) SL.Tracks.remove(t.id);
      return true;
    },
    tv,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
"""#
}
