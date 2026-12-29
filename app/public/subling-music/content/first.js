/* Subling — somebody new's first video: one short line at a time says what to do next (docs/GUIDE.md
   "Your first video"). Click a word, save it, and at the end practise what was saved. Only in that one
   video, never over an ad, and the cross ends all of it. settings.firstVideo is on for new people only
   and goes off as soon as the first line shows, so no other device starts over; how far it is stays
   in this browser (storage.local firstVideo). */
(function (g) {
  const SL = (g.SL = g.SL || {});
  const LOOK = 250; // ms between two looks
  const CLICK_FOR = 60e3; // how long the first line stays without a click
  const OFFER_FOR = 20e3; // the last one, once the site went on to its next video
  const NONE_AFTER = 6e3; // playing without subtitles: "find another video"
  const store = () => SL.api.storage.local;
  let st; // undefined: not read yet · null: nothing going on · { key, lang, step, words }
  let asked = false;
  let done = false; // over in this tab (the setting may take a moment to say so)
  let seen = 0; // ms the first line was on screen
  let offered = 0; // when the last one came up
  let bare = { key: '', ms: 0 };
  let held = null; // the first video as it was at the last look: { v, no, src, dur, at }
  const OVER = 'over'; // kept for good: never again in this browser, whatever the setting says

  function read() {
    if (asked) return;
    asked = true;
    const ok = (x) => ((done = done || x === OVER), x && typeof x.key === 'string' && Array.isArray(x.words) ? x : null);
    try {
      SL.api.storage.onChanged.addListener((c, area) => area === 'local' && c.firstVideo && (st = ok(c.firstVideo.newValue)));
    } catch {}
    store()
      .get('firstVideo')
      .then((r) => (st = ok(r.firstVideo)))
      .catch(() => (st = null));
  }
  const keep = () => store().set({ firstVideo: st }).catch(() => {});
  function end() {
    st = held = null;
    done = true;
    offered = 0;
    store().set({ firstVideo: OVER }).catch(() => {});
    if (SL.S.firstVideo) SL.setSettings({ firstVideo: false }).catch(() => {});
  }

  /** Which video this is (pageKey also tells two apart that only their ?v= names). */
  const keyOf = (pl) => (SL.pageKey ? g.location.hostname + ' ' + SL.pageKey() : pl.videoKey());
  /** Still the first video? A site can put its next one into the same page without a new address. The
   *  same file, or the same length going on at the same place (another quality), is the same video.
   *  null: not known yet, it is still loading. */
  function same(pl) {
    if (st.key !== keyOf(pl)) return false;
    const v = pl.video;
    if (!held || (held.v === v && held.no === pl.videoNo)) return true;
    if (!isFinite(v.duration)) return null;
    if (v.currentSrc && v.currentSrc === held.src) return true;
    return held.at > 10 && Math.abs(v.duration - held.dur) < 0.5 && Math.abs(v.currentTime - held.at) < 3;
  }
  const hold = (pl) => (held = { v: pl.video, no: pl.videoNo, src: pl.video.currentSrc, dur: pl.video.duration, at: pl.video.currentTime });
  /** A video of its own (no preview, ad or private window) that is being looked at. */
  const real = (pl) => pl.actAllowed() && !pl.onAir() && !document.hidden && pl.video.clientWidth >= (g.__SL_CTX ? 240 : 480);
  const lineOn = (pl) => {
    const p = pl.primary();
    return !!p && SL.sameLang(p.lang, SL.S.targetLang) && pl.curIdx.length > 0 && !!pl.pEl.querySelector('.w');
  };
  const click = () => (g.matchMedia && g.matchMedia('(hover: none)').matches ? 'Tap' : 'Click');

  /** What to say now: [text, button, run] or null. */
  function now(pl, ms) {
    const key = keyOf(pl);
    if (!st) {
      if (done || SL.S.firstVideo !== true || !real(pl)) return null;
      if (!lineOn(pl)) return none(pl, key, ms);
      st = { key, lang: SL.normLang(SL.S.targetLang), step: 1, words: [] };
      seen = 0;
      keep();
      SL.setSettings({ firstVideo: false }).catch(() => {});
    }
    const first = same(pl);
    if (first) hold(pl);
    if (offered) {
      const v = pl.video;
      if (first ? !v.ended && v.duration - v.currentTime > 3 : Date.now() - offered > OFFER_FOR) {
        if (!first) return void end();
        offered = 0; // watched again
        return null;
      }
      const n = st.words.length;
      if (n) return [n === 1 ? 'Practice the word you saved? It takes a moment.' : `Practice the ${n} words you saved? About a minute.`, 'Practice', () => practise(pl)];
    }
    if (!first) return first === false && real(pl) && lineOn(pl) ? void end() : null; // the first video is over
    if (st.step === 1) return pl.primary() && seen < CLICK_FOR ? ((seen += ms), [`${click()} a word to see what it means.`]) : null;
    if (st.step === 2) return SL.Card && SL.Card.isOpen() ? ['Press Add card to keep the word for practice.'] : null;
    return null;
  }

  /** YouTube says which subtitles a video has: with none at all, somebody new is told so. */
  function none(pl, key, ms) {
    const o = SL.subsOffer ? SL.subsOffer() : null;
    if (!o || o.partial || o.hasTarget || o.langs.length || pl.primary()) return null;
    if (bare.key !== key) bare = { key, ms: 0 };
    if (bare.ms < NONE_AFTER) {
      if (!pl.video.paused) bare.ms += ms;
      return null;
    }
    return [`This video has no ${SL.langName(SL.S.targetLang)} subtitles.`, ...find()];
  }
  /** The button to another video, for somebody new: ['Find a video', run]. */
  const find = () => ['Find a video', () => g.location.assign(SL.findVideosUrl(SL.S.targetLang, SL.findLevel(SL.S, SL.S.targetLang)))];

  function practise(pl) {
    const { lang, words } = st;
    end();
    store()
      .set({ practiceSet: { lang, title: pl.title(), words: words.slice(0, 15), at: Date.now() } })
      .then(() => pl.openPage('home/home.html#practice'))
      .catch(() => {});
  }

  function draw(pl, say) {
    const el = pl.stepEl;
    if (!say) return void (el.hidden || (el.hidden = true));
    pl.stepRun = say[2] || null;
    const t = el.querySelector('.nt');
    const b = el.querySelector('.nb');
    if (t.textContent !== say[0]) t.textContent = say[0];
    if (b.textContent !== (say[1] || '')) b.textContent = say[1] || '';
    b.hidden = !say[1];
    el.hidden = false;
    place(pl);
  }

  /** Where nothing is covered: under Subling's bar in the middle, beside the word's card, or under
   *  subtitles that stand at the top. Nowhere free: not shown. */
  function place(pl) {
    const el = pl.stepEl;
    const box = (x) => x && x.getBoundingClientRect();
    const card = SL.Card && SL.Card.isOpen() ? box(SL.root().querySelector('.sl-card')) : null;
    // The whole band the lines stand in, also between two lines, so it does not jump with each one.
    const s = pl.curIdx.length ? box(pl.subsEl) : null;
    if (s && s.height > 0) pl.stepBand = { top: s.top, bottom: s.bottom };
    const band = pl.stepBand;
    // (where the bar stands when it shows, also while it is hidden: the line does not jump with it)
    const zero = box(pl.stage).top;
    const bar = pl.bar && pl.bar.offsetHeight ? pl.bar.offsetTop + pl.bar.offsetHeight + 6 : 0;
    const free = () => {
      const r = box(el);
      if (r.top - zero < bar - 0.5) return false;
      if (card && r.left < card.right && r.right > card.left && r.top < card.bottom && r.bottom > card.top) return false;
      return !band || r.top >= band.bottom || r.bottom <= band.top;
    };
    const put = (at) => {
      if ((el.dataset.at || '') !== at) at ? (el.dataset.at = at) : delete el.dataset.at;
      const top = at === 'under' ? `${Math.round(Math.max(bar, band.bottom - zero + 10))}px` : '';
      if (el.style.top !== top) el.style.top = top;
      if (!top && box(el).top - zero < bar) el.style.top = `${Math.ceil(bar)}px`;
    };
    if (card && el.dataset.at && free()) return; // (stays put while the card grows)
    for (const at of band ? ['', 'left', 'right', 'under'] : ['', 'left', 'right']) {
      put(at);
      if (free()) return;
    }
    el.hidden = true;
  }

  SL.First = {
    /** From the player's loop. */
    tick(pl) {
      if (!pl.stepEl.hidden) place(pl); // at every turn: a new line may stand where it is
      const t = performance.now();
      const ms = t - (pl.stepAt || 0);
      if (ms < LOOK) return;
      pl.stepAt = t;
      if (!st && SL.S.firstVideo !== true && asked) return draw(pl, null);
      if (st === undefined) return read();
      // (one thing at a time: a note, the recap's box or an ad comes first)
      draw(pl, pl.inAd() || !pl.note.hidden || !pl.recapEl.hidden ? null : now(pl, Math.min(ms, 1000)));
    },
    /** The cross, or the button. */
    press(pl, go) {
      const run = go && pl.stepRun;
      pl.stepEl.hidden = true;
      if (run) return run();
      end();
    },
    /** What happens in the player (sessNote): a lookup, a card (made by hand, or by marking a word Learning). */
    note(pl, kind, d) {
      if (!st || !d || !same(pl)) return;
      const k = (w) => SL.normWord(w, st.lang);
      if (d.lang && SL.normLang(d.lang) !== st.lang) return;
      if (kind === 'lookup' && st.step === 1) st.step = 2;
      else if ((kind === 'card' || kind === 'kept') && d.word) {
        if (!st.words.some((x) => k(x.word) === k(d.word)) && st.words.length < 60) st.words.push({ word: String(d.word), sentence: String(d.sentence || '').slice(0, 400) });
        st.step = 3;
      } else return;
      keep();
    },
    /** The video ended: true when the saved words are offered (instead of the recap). */
    over(pl) {
      if (!st || !same(pl)) return false;
      if (!st.words.length) return end(), false;
      offered = offered || Date.now();
      return true;
    },
    /** For somebody who has not seen a first line yet: the button to another video. */
    find: () => (SL.S.firstVideo === true ? find() : null),
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
