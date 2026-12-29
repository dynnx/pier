/* Subling — a second scene for a word you keep forgetting (docs/CARDS.md "Scenes"): when it is said in
   something else you watch, that line is kept with its card. Only looks at lines already shown, with
   the translation already there: nothing is looked up or translated for this. The background
   (bg/cards.js addScene) decides: the card's meaning has to be in the line's translation. */
(function (g) {
  const SL = (g.SL = g.SL || {});
  const HOLD = 12; // lines a found one waits for its translation
  const TRIES = 4; // lines offered for one card in one video
  const same = (a, b) => !!a && !!b && SL.sameLang(a, b);

  function start(pl, key, lang) {
    const st = { key, lang, want: null, early: [], wait: [], tries: new Map(), used: new Set() };
    SL.send('cards.forgotten', { lang })
      .then((list) => {
        st.want = new Map();
        for (const [k, id, from] of Array.isArray(list) ? list : []) if (from !== key) st.want.set(k, (st.want.get(k) || []).concat(id));
        for (const x of st.early.splice(0)) find(st, x);
        look(pl, st);
      })
      .catch(() => (st.want = new Map()));
    return st;
  }
  function find(st, x) {
    for (const tk of x.toks) {
      const ids = tk.w && tk.k && st.want.get(tk.k);
      for (const id of ids || []) {
        if (st.used.has(id) || (st.tries.get(id) || 0) >= TRIES || st.wait.some((w) => w.id === id && w.cue === x.cue)) continue;
        st.tries.set(id, (st.tries.get(id) || 0) + 1);
        st.wait.push({ id, cue: x.cue, text: x.text, word: tk.t, age: 0 });
      }
    }
  }
  /** Lines that have their translation by now are offered; the others wait a little longer. */
  function look(pl, st) {
    if (!st.wait.length) return;
    const s = pl.secondaryId === 'machine' ? null : pl.secondary();
    if (s && !same(s.lang, SL.S.nativeLang)) return void (st.wait = []);
    st.wait = st.wait.filter((w) => {
      if (st.used.has(w.id)) return false;
      const tr = pl.translationFor(w.cue);
      if (!tr) return ++w.age < HOLD;
      const d = SL.S.subtitleDelay || 0;
      const time = Math.max(0, w.cue.start + d);
      SL.send('cards.scene', { id: w.id, scene: { text: w.text, tr: tr.replace(/\s+/g, ' ').trim(), word: w.word, title: pl.title(), url: pl.pageUrl(), time, end: isFinite(w.cue.end) ? w.cue.end + d : null } })
        .then((ok) => ok && st.used.add(w.id))
        .catch(() => {});
      return false;
    });
  }
  /** A line shown for the first time in this video (player.js actCount). */
  function heard(pl, p, cue, text, toks) {
    if (p.live || p.made || pl.onAir() || !pl.actAllowed()) return;
    const key = pl.videoKey();
    const lang = SL.normLang(p.lang);
    let st = pl.scenes;
    if (!st || st.key !== key || st.lang !== lang) st = pl.scenes = start(pl, key, lang);
    // (a word alone is no scene; a very long line was cut)
    if (text.length < 200 && toks.filter((t) => t.w).length > 1) {
      const x = { cue, text, toks };
      if (st.want) find(st, x);
      else if (st.early.length < 40) st.early.push(x);
    }
    if (st.want) look(pl, st);
  }
  SL.Scenes = { heard };
})(typeof globalThis !== 'undefined' ? globalThis : self);
