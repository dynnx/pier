/* Subling — when a site changes its player. The page shows captions and Subling has none: after
 * 20 seconds of playing it tries the next way by itself, one at a time and each once a video:
 *   file    the site's list asked for once more, and every text answer looked at, whatever its name
 *   tracks  the player's own text tracks, also those not marked as subtitles
 *   text    the words as they stand on the page, wherever they are now
 * Nothing is tried, and nothing asked for, while no captions are seen on the page.
 */
(function (g) {
  const SL = (g.SL = g.SL || {});

  const AFTER = 20; // seconds played without lines
  const ORDER = [['file', 6], ['tracks', 5], ['text', 30]]; // [way, seconds it gets] (on the page nothing may be said for a while)
  const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;
  /** The same words, however they are set: for telling whether a file says what the page shows. */
  const plain = (s) => String(s || '').toLowerCase().replace(/<[^>]*>/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');

  // ------------------------------------------------------------ are these captions?
  /** What stood in one place over the picture, look by look. */
  class Place {
    constructor() {
      this.looks = 0; // looks while something stood there
      this.most = 0; // the most pieces at once
      this.texts = new Map(); // text -> { n: looks it was there, from: video time, stay: seconds in one go, part: it stood there already }
      this.last = new Set(); // the texts of the last look
      this.kinds = []; // for the selector: each piece's own marks and its parents'
      this.boxes = []; // where they stood, in parts of the picture: [left, top, right, bottom]
      this.room = null; // the parts of the page that held every piece so far, the innermost first
      this.depth = 0; // how far the innermost is above a piece
      this.gaps = 0; // times it stood empty between two texts
      this.away = false;
      this.near = false; // seen inside the player, not only on the whole page
      this.talks = false; // its text changed while the video stood still: not what is said in it
    }
    add(pieces, time) {
      this.looks++;
      const before = this.away ? new Set() : this.last;
      if (this.away) this.gaps++;
      this.away = false;
      this.last = new Set(pieces.map((p) => p.text));
      for (const { el } of pieces) {
        if (!el) continue;
        const up = [];
        for (let e = el; e; e = e.parentElement) up.push(e);
        this.room = this.room ? this.room.filter((e) => up.includes(e)) : up;
        this.depth = up.indexOf(this.room[0]);
      }
      this.most = Math.max(this.most, pieces.length);
      for (const p of pieces) {
        const t = this.texts.get(p.text) || { n: 0, from: time, since: time, stay: 0, part: this.looks === 1 };
        if (!before.has(p.text)) t.since = time;
        t.n++;
        t.stay = Math.max(t.stay, time - t.since);
        this.texts.set(p.text, t);
        if (p.marks && this.kinds.length < 20) this.kinds.push(p.marks);
        if (p.box) this.boxes = this.boxes.slice(-60).concat([p.box]);
      }
      while (this.texts.size > 40) this.texts.delete(this.texts.keys().next().value);
    }
    /** Captions change: three texts at least, over six seconds, none of them always there, and more
     *  than a number counting. Now and then nobody speaks, and a line is gone after some seconds (a
     *  chapter's title and one message after the other are always there, or stay long). */
    captions() {
      const all = [...this.texts];
      if (this.talks || this.gaps < 2) return false;
      // (only those seen from their beginning to their end say how long one stays)
      const stay = all.filter(([t, x]) => !x.part && (this.away || !this.last.has(t))).map(([, x]) => x.stay).sort((a, b) => a - b);
      if (!stay.length || stay[stay.length >> 1] > 8) return false;
      if (this.most > 3 || new Set(all.map(([t]) => t.replace(/\p{N}+/gu, '#'))).size < 3) return false;
      const at = all.map(([, x]) => x.from);
      if (Math.max(...at) - Math.min(...at) < 6) return false;
      if (all.some(([, x]) => this.looks >= 8 && x.n > this.looks * 0.7)) return false;
      return all.some(([t]) => letters(t) >= 8 || /[぀-ヿ㐀-鿿가-힯฀-๿]{4}/u.test(t));
    }
  }

  /** A text that could be a caption: words, not a clock, not a page of them. */
  const wordy = (s) => s.length > 1 && s.length <= 250 && letters(s) >= 2;

  // ------------------------------------------------------------ looking at the page
  const INLINE = /^(I|B|EM|U|STRONG|BR|RUBY|RT|FONT|MARK)$/;
  const marksOf = (el, root) => {
    const out = [];
    for (let e = el; e && e !== root && out.length < 8; e = e.parentElement) {
      out.push({ tag: e.tagName.toLowerCase(), id: e.id || '', test: e.getAttribute('data-testid') || '', cls: [...e.classList] });
    }
    return out;
  };

  /** The part of the page the player fills. */
  function frameOf(video) {
    const v = video.getBoundingClientRect();
    let box = video.parentElement;
    for (let e = box; e && e !== document.documentElement; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      if (r.width > v.width * 1.35 || r.height > v.height * 1.35) break;
      box = e;
    }
    return box;
  }

  /** The texts standing over the picture where captions stand: { key of the place: [{ text, marks }] }. */
  function look(video, wide) {
    const out = new Map();
    if (video.getRootNode() !== document) return out; // (a player in a shadow root: its parts can't be named from the page)
    const root = wide ? document.body : frameOf(video);
    if (!root) return out;
    const v = video.getBoundingClientRect();
    const no = SL.sites.CTRL;
    const seen = new Set();
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(), i = 0; n && i < 3000; n = walk.nextNode(), i++) {
      if (n.data.length > 250 || !letters(n.data)) continue;
      let el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION)$/.test(el.tagName)) continue;
      while (el.parentElement && el.parentElement !== root) {
        const up = el.parentElement;
        if (!INLINE.test(el.tagName) && !/^inline/.test(getComputedStyle(el).display)) break;
        if (up.contains(video) || up.textContent.length > 300 || up.getBoundingClientRect().height > v.height * 0.45) break;
        el = up;
      }
      if (seen.has(el) || el.contains(video)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      if (!r.width || !r.height || r.height > v.height * 0.45) continue;
      if (r.left < v.left - 2 || r.right > v.right + 2 || r.top < v.top - 2 || r.bottom > v.bottom + 2) continue;
      if (x < v.left + v.width * 0.2 || x > v.left + v.width * 0.8) continue;
      let ctrl = false;
      for (let e = el, k = 0; e && e !== root && k < 4 && !ctrl; e = e.parentElement, k++) ctrl = e.matches(no) || e.matches('a[href],[role="slider"],[role="tooltip"],[role="timer"],[contenteditable]');
      if (ctrl) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const text = (el.innerText || '').trim();
      if (!wordy(text)) continue;
      const marks = marksOf(el, root);
      const key = marks.map((m, k) => m.tag + (k < 3 ? '#' + m.id + '.' + (m.cls[0] || '') : '')).join('<');
      if (!out.has(key)) out.set(key, []);
      const box = [(r.left - v.left) / v.width, (r.top - v.top) / v.height, (r.right - v.left) / v.width, (r.bottom - v.top) / v.height];
      out.get(key).push({ text, marks, el, box });
    }
    return out;
  }

  /** The same place, by the marks of two pieces: the same tags, and a name in common wherever there are any. */
  function alike(a, b) {
    if (!a || !b) return false;
    for (let k = 0; k < Math.min(3, a.length, b.length); k++) {
      const [x, y] = [a[k], b[k]];
      if (x.tag !== y.tag || x.id !== y.id || (x.cls.length || y.cls.length ? !x.cls.some((c) => y.cls.includes(c)) : false)) return false;
    }
    return true;
  }

  /** One selector for all the pieces seen in a place, from the marks they share; '' when nothing names it.
   *  The caption or the part around it has to have a name: known by a name further out, the player's
   *  buttons could be taken for it and hidden. */
  function selectorFor(kinds, esc = (s) => (g.CSS && g.CSS.escape ? g.CSS.escape(s) : s)) {
    if (!kinds.length) return '';
    const parts = [];
    let named = 0;
    for (let k = 0; k < Math.min(...kinds.map((m) => m.length)); k++) {
      const at = kinds.map((m) => m[k]);
      const a = at[0];
      if (at.some((m) => m.tag !== a.tag)) break;
      let s = a.tag;
      const one = (f) => a[f] && at.every((m) => m[f] === a[f]);
      if (one('id')) s += '#' + esc(a.id);
      if (one('test')) s += `[data-testid="${a.test.replace(/["\\]/g, '\\$&')}"]`;
      for (const c of a.cls) if (at.every((m) => m.cls.includes(c))) s += '.' + esc(c);
      parts.unshift(s);
      if (s !== a.tag) named++;
      if (!named && k >= 1) return '';
      if (named && parts.length >= 3) break;
    }
    return named ? parts.join('>') : '';
  }

  // Names alone are not enough: a site may use the same ones for its buttons, cards and lists. Only
  // what stands inside the part of the page the captions stood in is read and hidden. That part is
  // marked; everything outside it is left alone, now and later.
  const MARK = 'data-subling-captions';
  const CONTROLS = 'video,button,input,select,textarea,a[href],[role="button"],[role="slider"],[role="link"]';
  const inside = (sel) => `${sel}:is([${MARK}],[${MARK}] *)`;

  const inPicture = (e, v) => {
    const r = e.getBoundingClientRect();
    return r.height <= v.height * 0.45 && (!r.width || !r.height || (r.left >= v.left - 2 && r.right <= v.right + 2 && r.top >= v.top - 2 && r.bottom <= v.bottom + 2));
  };
  const matches = (sel, home) => {
    try {
      return [...(home || document).querySelectorAll(sel)].concat(home && home.matches(sel) ? home : []);
    } catch {
      return null;
    }
  };

  /** Does this part of the page (home) hold captions, by this selector, and nothing beside them? */
  function fits(sel, video, home) {
    if (!home || !home.isConnected || home === document.body || home === document.documentElement || home.matches(CONTROLS) || home.closest('button,a[href]') || home.querySelector(CONTROLS)) return false;
    const list = matches(sel, home);
    const v = video.getBoundingClientRect();
    if (!list || list.filter((e) => (e.textContent || '').trim()).length > 3 || !list.every((e) => inPicture(e, v))) return false;
    const walk = document.createTreeWalker(home, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(), i = 0; n && i < 500; n = walk.nextNode(), i++) {
      const el = n.parentElement;
      if (!letters(n.data) || list.some((e) => e.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2 && (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ lines in a form not known yet
  const START = ['start', 'from', 'begin', 'startTime', 'start_time', 'startMs', 'start_ms', 'tStartMs', 'startOffset', 'time', 't'];
  const END = ['end', 'to', 'stop', 'endTime', 'end_time', 'endMs', 'end_ms', 'endOffset'];
  const LONG = ['duration', 'dur', 'length', 'd', 'dDurationMs', 'durationMs'];
  const TEXT = ['text', 'content', 'caption', 'subtitle', 'line', 'body', 'value', 'utf8', 'sentence'];
  const secs = (x) => {
    if (typeof x === 'number') return x;
    if (typeof x !== 'string' || !x.trim()) return NaN;
    if (!x.includes(':')) return Number(x);
    return x.trim().replace(',', '.').split(':').reduce((n, p) => n * 60 + Number(p), 0);
  };
  const pick = (o, names) => names.find((k) => o[k] != null && typeof o[k] !== 'object');

  /** The lines in a JSON answer: the longest list of things with a time and a text. [] when there is none. */
  function linesIn(json) {
    let top;
    try {
      top = JSON.parse(json);
    } catch {
      return [];
    }
    let best = [];
    let left = 20000;
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8 || left-- < 0) return;
      if (Array.isArray(o) && o.length >= 5) {
        const cues = [];
        let ms = false;
        for (const x of o) {
          if (!x || typeof x !== 'object') continue;
          const s = pick(x, START);
          const t = pick(x, TEXT);
          if (!s || !t || typeof x[t] !== 'string' || !x[t].trim()) continue;
          const start = secs(x[s]);
          const e = pick(x, END);
          const d = pick(x, LONG);
          const end = e ? secs(x[e]) : d ? start + secs(x[d]) : NaN;
          if (!(start >= 0)) continue;
          if (/ms$/i.test(s)) ms = true;
          cues.push({ start, end, text: SL.parse.cleanText(x[t]) });
        }
        if (cues.length >= 5 && cues.length >= o.length * 0.6 && cues.length > best.length) {
          cues.sort((a, b) => a.start - b.start);
          const spans = cues.map((c) => c.end - c.start).filter((n) => n > 0).sort((a, b) => a - b);
          const steps = cues.slice(1).map((c, i) => c.start - cues[i].start).sort((a, b) => a - b);
          const usual = spans.length ? spans[spans.length >> 1] : steps[steps.length >> 1];
          const by = ms || usual > 100 ? 1000 : 1;
          best = cues.map((c, i) => {
            const next = i + 1 < cues.length ? cues[i + 1].start : c.start + 4 * by;
            const end = c.end > c.start ? c.end : Math.min(next, c.start + 6 * by);
            return { start: c.start / by, end: end / by, text: c.text };
          }).filter((c) => c.text && c.end > c.start);
        }
      }
      for (const k in o) walk(o[k], depth + 1);
    };
    walk(top, 0);
    return best;
  }

  /** Do these lines say, about then, what stood on the page? shown: [text, video time]. */
  function saysSame(cues, shown) {
    return shown.some(([text, at]) => {
      const p = plain(text);
      return p.length >= 4 && cues.some((c) => Math.abs(c.start - at) < 12 && ((q) => q.length >= 4 && (p.includes(q) || q.includes(p)))(plain(c.text)));
    });
  }

  // ------------------------------------------------------------ one way after the other
  /**
   * o: { video(), busy() (an ad, Subling off), lines(): the way the lines there are came, '' for none,
   * run: { file, tracks, text }: starts a way (text gets the selector), done(won, sel): the tries are over,
   * won is the way that works on this page or '', sel where the page shows its own captions, which are to
   * be hidden now (both take() it first); look: for tests }.
   */
  class Ways {
    constructor(o) {
      this.o = o;
      this.learned = ''; // the way that worked on this page before: its next video starts with it on
      this.way = -1;
      this.home = null; // where the page's own captions stand, once taken: { el, sel, depth, marks }
      this.still = null; // the video standing still: { t, n: ticks, texts: place -> what stood there }
      this.reset();
    }
    /** The page's own captions are found by this selector: marks their part of the page and returns
     *  the selector for what is in it, or '' when they can't be told from what is around them. */
    take(sel) {
      const p = this.found;
      const el = p && p.room && p.room.find((e) => e.isConnected);
      if (!sel || !el || !fits(sel, this.o.video(), el)) return '';
      this.mark(el);
      this.home = { el, sel, depth: p.depth + p.room.indexOf(el), marks: marksOf(el, document.documentElement) };
      return inside(sel);
    }
    mark(el) {
      for (const e of document.querySelectorAll(`[${MARK}]`)) if (e !== el) e.removeAttribute(MARK);
      if (el) el.setAttribute(MARK, '');
    }
    /** The part taken: found again when the site has built its player anew, and given back when what
     *  stands there goes on talking while the video stands still. */
    keep(v) {
      const h = this.home;
      if (!h.el.isConnected) {
        const box = v.getBoundingClientRect();
        const at = new Set();
        for (let e of matches(h.sel) || []) {
          if (!(e.textContent || '').trim() || !inPicture(e, box)) continue;
          for (let k = 0; e && k < h.depth; k++) e = e.parentElement;
          if (e && alike(h.marks, marksOf(e, document.documentElement)) && fits(h.sel, v, e)) at.add(e);
        }
        if (at.size !== 1) return;
        h.el = [...at][0];
        this.mark(h.el);
      }
      const there = () => (matches(h.sel, h.el) || []).map((e) => (e.textContent || '').trim()).join('\n');
      if (this.stands(v, () => new Map([[h, there()]])).length) {
        this.mark(null);
        this.home = null;
      }
    }
    /** While the video stands still: the places whose text is another than when it stopped. read(): place -> text. */
    stands(v, read) {
      if (!v.paused || v.seeking || (this.still && this.still.t !== v.currentTime)) this.still = null;
      if (!v.paused || v.seeking) return [];
      const s = (this.still = this.still || { t: v.currentTime, n: 0, texts: null });
      // (settled first, then a look a second, for a while)
      if (++s.n < 4 || s.n > 120 || s.n % 2) return [];
      const now = read();
      if (!s.texts) return (s.texts = now), [];
      const other = [...now].filter(([p, text]) => text && s.texts.get(p) && s.texts.get(p) !== text).map(([p]) => p);
      for (const [p, text] of now) if (text && !s.texts.get(p)) s.texts.set(p, text); // (it was between two texts)
      return other;
    }
    reset() {
      if (this.way >= 0 && !this.over) this.end(''); // left in the middle of it
      this.played = 0;
      this.at = null; // the video's time at the last tick
      this.places = new Map();
      this.found = null;
      this.n = 0; // looks so far
      this.lookAt = 0;
      this.way = -1; // of ORDER, the one being tried
      this.until = 0;
      this.tried = []; // for the report: 'file: no', 'tracks: yes'
      this.over = false;
    }
    /** What stood on the page, newest last. */
    shown() {
      return this.found ? [...this.found.texts].map(([t, x]) => [t, x.from]) : [];
    }
    /** Does this text track of the player say what stands on the page? */
    saysShown(tt) {
      const cues = [];
      for (const c of tt.cues || []) if (typeof c.text === 'string' && c.text) cues.push({ start: c.startTime, end: c.endTime, text: c.text });
      return saysSame(cues, this.shown()) || (this.learned === 'tracks' && cues.length > 0 && !/^\s*[{\[<]/.test(cues[0].text));
    }
    /** Where the page's captions stood, and every text that stands over the picture now. */
    boxes(video) {
      const out = this.found ? [...this.found.boxes] : [];
      for (const pieces of (this.o.look || look)(video, true).values()) for (const p of pieces) if (p.box) out.push(p.box);
      return out;
    }
    /** For "Copy report": '' while nothing had to be tried. */
    report() {
      return this.tried.filter(Boolean);
    }
    tick() {
      const v = this.o.video();
      if (this.home && v && !this.o.busy()) this.keep(v);
      if (this.over) return;
      if (!v || this.o.busy()) return void (this.at = null);
      const t = v.currentTime;
      const step = this.at == null ? 0 : t - this.at;
      this.at = t;
      const by = this.o.lines();
      if (by) return this.won(by);
      if (v.paused && this.places.size && this.way < 0 && !this.home) {
        const read = () => new Map([...this.sort((this.o.look || look)(v))].map(([p, pieces]) => [p, pieces.map((x) => x.text).join('\n')]));
        for (const p of this.stands(v, read)) p.talks = true;
      }
      if (v.paused || !(step > 0 && step < 3)) return; // paused, or moved to another place
      const now = (this.played += step);
      if (this.way >= 0) {
        if (now >= this.until) this.next();
        return;
      }
      // Often at first, then now and then: captions may be turned on later.
      if (now < AFTER - 12 || now < this.lookAt) return;
      this.lookAt = now + (now < 90 ? 0.7 : 3);
      const wide = ++this.n % 3 === 0;
      const there = this.sort((this.o.look || look)(v, wide), true);
      for (const [p, pieces] of there) {
        if (!wide) p.near = true;
        p.add(pieces, t);
        if (!this.found && p.captions()) this.found = p;
      }
      for (const p of this.places.values()) if (!there.has(p) && (wide || p.near)) p.away = true;
      while (this.places.size > 60) this.places.delete(this.places.keys().next().value);
      if (this.found && now >= AFTER) this.next();
      else if (now < AFTER) this.found = null; // (seen again by then)
    }
    /** What a look found, by place: { place: [pieces] }. fresh: also places not seen before. */
    sort(seen, fresh) {
      const there = new Map();
      for (const [key, pieces] of seen) {
        // (a line may carry marks of its own beside the ones they share: "in", "out", "left")
        const like = this.places.has(key) ? key : [...this.places.keys()].find((k) => alike(this.places.get(k).kinds[0], pieces[0].marks)) || key;
        if (!this.places.has(like)) {
          if (!fresh) continue;
          this.places.set(like, new Place());
        }
        const p = this.places.get(like);
        there.set(p, (there.get(p) || []).concat(pieces));
        if (!p.kinds.length) p.kinds.push(pieces[0].marks);
      }
      return there;
    }
    won(name) {
      if (this.way < 0) return; // lines came the usual way
      this.tried[this.way] = ORDER[this.way][0] + ': no';
      const i = ORDER.findIndex(([n]) => n === name);
      this.tried[i] = name + ': yes'; // (a file may come while the next way is being tried)
      this.end(name);
    }
    end(won) {
      this.over = true;
      if (won) this.learned = won;
      else if (this.home && !this.learned) this.mark(null), (this.home = null); // (it brought nothing: shown again)
      if (this.o.done) this.o.done(this.learned, won && won !== 'text' && this.found ? selectorFor(this.found.kinds) : '');
    }
    next() {
      if (this.way >= 0) this.tried[this.way] = ORDER[this.way][0] + ': no';
      if (++this.way >= ORDER.length) {
        this.end('');
        if (this.o.none) this.o.none();
        return;
      }
      const [name, time] = ORDER[this.way];
      this.tried[this.way] = name + ': trying';
      this.until = this.played + time;
      try {
        this.o.run[name](name === 'text' ? selectorFor(this.found.kinds) : undefined);
      } catch (e) {
        SL.noteError && SL.noteError(e, 'ways ' + name);
      }
    }
  }

  SL.Ways = Object.assign(Ways, { Place, look, fits, selectorFor, linesIn, saysSame });
})(typeof globalThis !== 'undefined' ? globalThis : self);
