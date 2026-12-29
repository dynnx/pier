/* Subling — the set of subtitle tracks known for the current video, from any source:
 * captured files, Netflix manifest, YouTube, <track> elements, on-screen text, user files.
 */
(function (g) {
  const SL = (g.SL = g.SL || {});

  const RANK = { file: 6, netflix: 5, tubi: 5, youtube: 5, network: 4, track: 4, 'youtube-asr': 3, made: 3, 'youtube-tr': 2, machine: 2, dom: 1 };

  const Tracks = {
    map: new Map(),
    listeners: new Set(),
    pageKey: '',

    on(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    },
    emit() {
      clearTimeout(this._t);
      this._t = setTimeout(() => this.listeners.forEach((fn) => fn()), 30);
    },
    list() {
      // The same subtitles reached twice (a page's <track> is both fetched and read from the
      // player's text tracks): listed once, the first one kept.
      const seen = new Set();
      return [...this.map.values()].filter((t) => {
        if (!t.cues.length) return t.source === 'dom';
        if (t.live || t.source === 'dom' || t.source === 'machine') return true;
        const a = t.cues[0];
        const z = t.cues[t.cues.length - 1];
        const fp = [t.lang, t.forced ? 'f' : '', t.cues.length, a.start.toFixed(1), a.text, z.start.toFixed(1), z.text].join('|');
        if (seen.has(fp)) return false;
        seen.add(fp);
        return true;
      });
    },
    get(id) {
      return this.map.get(id);
    },
    clear(reason) {
      this.gen = (this.gen || 0) + 1;
      this.map.clear();
      groups.clear();
      this.emit();
    },

    /**
     * Add or extend a track. Returns the track. replace: the lines as the player has them now, which
     * may be a part of the video's (after a seek) or another video's (moved: it plays another file).
     */
    put(t) {
      const cur = this.map.get(t.id);
      if (cur) {
        if (t.replace) {
          const now = sameVideo(cur, t.cues, t.moved) ? refill(cur.cues, t.cues) : null;
          cur.cues = now || t.cues;
          if (!now) {
            cur.era = (cur.era || 0) + 1;
            cur.moved = false;
            cur.agree = 1;
            if (t.lang) cur.lang = SL.normLang(t.lang);
            if (t.label) cur.label = t.label;
            for (const id of this.map.keys()) if (id.startsWith('mt:' + t.id + ':')) this.map.delete(id); // translations of the old lines
          }
        } else if (t.append) {
          cur.cues = mergeCues(cur.cues, t.cues);
        } else if (t.cues && t.cues.length >= cur.cues.length) {
          cur.cues = t.cues;
        }
        if (t.lang && !cur.lang) cur.lang = t.lang;
        cur.rev = (cur.rev || 0) + 1;
        this.emit();
        return cur;
      }
      const track = {
        id: t.id,
        lang: SL.normLang(t.lang || ''),
        label: t.label || '',
        source: t.source || 'network',
        url: t.url || '',
        forced: !!t.forced,
        cc: !!t.cc,
        cues: t.cues || [],
        at: performance.now(),
        rev: 1,
        live: !!t.live,
      };
      this.map.set(track.id, track);
      this.emit();
      return track;
    },

    remove(id) {
      this.map.delete(id);
      for (const k of this.map.keys()) if (k.startsWith('mt:' + id + ':')) this.map.delete(k); // its translations
      this.emit();
    },

    /** The tracks made from files the page fetched, to put back when it shows the same video again. */
    captured() {
      return [...this.map.values()].filter((t) => t.source === 'network' && t.id.startsWith('net:') && t.cues.length).map((track) => ({ track, key: track.id.slice(4).replace(/~\d+$/, ''), pieces: groups.get(track.id.slice(4)) }));
    },
    /** Beside what the page has fetched since: the same file again is one track. */
    putBack(list) {
      for (const { track, key, pieces } of list) {
        if (pieces && !groups.has(key)) groups.set(key, pieces);
        else if (pieces && pieces.sure) continue; // moved to its place; the page loads that stream anew
        const id = trackIdFor(key, track.cues, track.lang);
        if (this.map.has(id)) this.put({ id, cues: track.cues, append: true });
        else {
          track.id = id;
          this.map.set(id, track);
        }
      }
      this.emit();
    },

    /** Do these lines plainly say other things than `old` at the same times? */
    unlike(old, cues) {
      const { same, differ } = compare(old, cues);
      return differ >= 5 && same <= differ / 5;
    },

    /** Best track in a language, by source quality and size. */
    best(lang, exceptId) {
      const list = this.list().filter((t) => t.id !== exceptId && t.lang && SL.sameLang(t.lang, lang));
      list.sort((a, b) => score(b) - score(a));
      return list[0] || null;
    },
  };

  function score(t) {
    let s = (RANK[t.source] || 0) * 1000 + Math.min(t.cues.length, 999);
    if (t.forced) s -= 4000;
    if (t.cc) s -= 300; // plain subtitles read better than SDH
    return s;
  }

  function mergeCues(a, b) {
    if (!a.length) return b.slice();
    const all = a.concat(b).sort((x, y) => x.start - y.start || x.end - y.end);
    const out = [];
    const seen = new Set();
    for (const c of all) {
      const k = c.start + '|' + c.end + '|' + c.text;
      if (seen.has(k)) continue;
      seen.add(k);
      const p = out[out.length - 1];
      if (p && p.text === c.text && c.start - p.end < 0.1) {
        p.end = Math.max(p.end, c.end);
        continue;
      }
      out.push(c);
    }
    return out;
  }

  /** Calls fn(c, the lines of `list` on screen at the same time as c) for each of `cues`; both in time order. */
  function together(list, cues, fn) {
    let top = 0;
    const ends = list.map((c) => (top = Math.max(top, c.end))); // the latest end so far
    let n = 0;
    for (const c of cues) {
      while (n < list.length && list[n].start < c.end - 0.05) n++;
      while (n > 0 && list[n - 1].start >= c.end - 0.05) n--;
      const hits = [];
      for (let i = n - 1; i >= 0 && ends[i] > c.start + 0.05; i--) if (list[i].end > c.start + 0.05) hits.push(list[i]);
      fn(c, hits);
    }
  }

  /** Of the lines `now` that are on screen at the same time as one of `old`: how many say the same, and how many differ. */
  function compare(old, now) {
    let same = 0;
    let differ = 0;
    together(old, now, (c, hits) => {
      if (hits.length) hits.some((h) => h.text === c.text) ? same++ : differ++;
    });
    return { same, differ };
  }

  /**
   * Are these lines of the same video as the ones track t has? Most of those at the same time say the
   * same. Once the player has changed its file nearly all have to, also in what was read before it did
   * and in what comes after: the next episode may open with the same song.
   */
  function sameVideo(t, now, moved) {
    const { same, differ } = compare(t.cues, now);
    const share = same + differ ? same / (same + differ) : moved ? 0 : 1;
    t.agree = Math.min(t.agree == null ? 1 : t.agree, share); // the least so far
    if (moved) t.moved = true;
    return t.moved ? t.agree >= 0.9 : share >= 0.5;
  }

  /** The lines as they are now, with the known ones from parts of the video the player let go of. */
  function refill(old, now) {
    const key = (c) => c.start + '|' + c.end + '|' + c.text;
    const known = new Map(old.map((c) => [key(c), c])); // the same line stays the same object: its translation hangs on it
    const out = new Set(now.map((c) => known.get(key(c)) || c));
    together(now, old, (c, hits) => {
      if (!hits.length) out.add(c);
    });
    return [...out].sort((a, b) => a.start - b.start || a.end - b.end);
  }

  const NAMES_FILE = ['id', 'vid', 'video', 'video_id', 'sub', 'sub_id', 'subtitle', 'subtitle_id', 'caption', 'caption_id', 'file', 'locale', 'hl', 'l'];

  /** Group key for segmented subtitle streams (HLS/DASH): same path with the number removed. */
  function groupKey(url, cues) {
    try {
      const u = new URL(url, location.href);
      const parts = u.pathname.split('/');
      const last = parts.pop() || '';
      const normLast = last.replace(/\d+/g, '#');
      const dir = parts.join('/');
      // fileSequence12.webvtt, sub_vtt3.vtt: a number right before the extension is a segment
      // index when the name says so, or when the file covers under a minute (full files like
      // en1.vtt / en2.vtt stay apart).
      const span = cues && cues.length ? cues.reduce((m, c) => Math.max(m, c.end), 0) - cues[0].start : Infinity;
      const segmented =
        /\d/.test(last) &&
        (/seg|frag|chunk|part|seq|-\d+\.|_\d+\.|\/\d+\.(vtt|webvtt)/i.test('/' + last) || (/[a-z]\d+\.(vtt|webvtt)$/i.test(last) && span < 60));
      const q = ['v', 'lang', 'tlang', 'kind', 'name', 'track', 'language'].map((k) => u.searchParams.get(k) || '').join('|');
      // What else may name the file; not tokens and times, which change for the same one. A number in it
      // may count pieces (?file=seg_12.vtt, ?id=12), so it is left out: otherFile tells whole files apart.
      const more = NAMES_FILE.map((k) => (u.searchParams.get(k) ? '|' + k + '=' + u.searchParams.get(k).replace(/\d+/g, '#') : '')).join('');
      return u.host + (segmented ? dir + '/' + normLast : u.pathname + '?' + q + more);
    } catch {
      return String(url);
    }
  }

  /**
   * Is this file another one than the track its address leads to (8837123.vtt and 8837124.vtt: two
   * languages, not two pieces)? Then other things are said at the same times. Pieces are short and
   * may each count from zero, so only a file over a minute is told by that, or one whose language
   * the page gives. A <track> element (whole) never names a piece: its file is another one unless it
   * says the same.
   */
  function otherFile(t, cues, lang, whole) {
    const long = cues.reduce((m, c) => Math.max(m, c.end), 0) - cues[0].start >= 60;
    const other = !!lang && !!t.lang && !SL.sameLang(lang, t.lang);
    if (!long && !other && !whole) return false;
    const { same, differ } = compare(t.cues, cues);
    if (whole) return differ >= same;
    return differ > same && (other || differ > 2);
  }

  /** The language of a short file that says other things than the track its address leads to, when its words leave no doubt. */
  async function plainLang(key, cues) {
    const t = Tracks.get('net:' + key);
    const text = cues.map((c) => c.text).join('\n');
    if (!t || letters(text) < SHORT_SAMPLE) return '';
    const { same, differ } = compare(t.cues, cues);
    if (differ <= same) return '';
    const det = await SL.detectLang(text);
    return det && det.pct >= 60 ? det.lang : '';
  }

  /** The id of the track a captured file belongs to: its group's, or the next one free for another file of that name. */
  function trackIdFor(key, cues, lang, whole) {
    for (let n = 1; ; n++) {
      const id = 'net:' + key + (n > 1 ? '~' + n : '');
      const t = Tracks.get(id);
      if (!t || !otherFile(t, cues, lang, whole)) return id;
    }
  }

  // Pieces of an HLS stream whose lines each count from zero: group key -> { list: Map(number ->
  // { off, cues }), done, seen, start }. Their X-TIMESTAMP-MAP says where each belongs.
  const groups = new Map();
  const WRAP = 2 ** 33 / 90000; // the stream's clock starts over after about 26 hours

  function notePiece(key, url, text, cues) {
    let g = groups.get(key);
    if (g && g.done) return;
    const off = SL.parse.vttOffset(text);
    const n = (url.split(/[?#]/)[0].split('/').pop().match(/(\d+)\D*$/) || [])[1];
    if (!g) groups.set(key, (g = { list: new Map(), done: false }));
    if (off == null || n == null) g.done = true;
    else {
      const first = g.list.values().next().value;
      g.list.set(+n, { off: first ? off - WRAP * Math.round((off - first.off) / WRAP) : off, cues: cues.map((c) => Object.assign({}, c)) });
      const v = SL.player && SL.player.video;
      // Where the video was when the first piece came, or as soon as it was somewhere.
      if (!g.seen && v && v.currentTime > 0) g.seen = { t: v.currentTime, late: g.list.size > 1 };
      // Most streams say the same in every piece, and their lines are in the video's time already.
      if (g.list.size >= 8 && new Set([...g.list.values()].map((p) => p.off.toFixed(1))).size < g.list.size / 2) g.done = true;
    }
    if (g.done) g.list.clear();
  }

  /**
   * All lines of a group at their place in the video, or null when they are to be taken as they are:
   * unless every piece has its own offset, growing with its number, and it is sure that its lines count
   * from its own start. The stream's start has to be known too: piece 0 or 1, or reckoned back.
   */
  function placed(key) {
    const g = groups.get(key);
    if (!g || g.done || g.list.size < 3) return null;
    const list = [...g.list].sort((a, b) => a[0] - b[0]);
    const [n0, zero] = list[0];
    let long = 0; // the longest piece
    for (let i = 1; i < list.length; i++) {
      const step = (list[i][1].off - list[i - 1][1].off) / (list[i][0] - list[i - 1][0]);
      if (!(step > 0.5 && step < 120)) return null;
      long = Math.max(long, step);
    }
    if (!g.sure && !(g.sure = fromZero(list.map(([, p]) => p), long))) return null;
    let start = zero.off;
    if (n0 > 0 && g.start == null) g.start = startOf(g, list);
    if (n0 > 0 && g.start != null) start = g.start;
    else if (n0 > 1) return null;
    return list.flatMap(([, p]) => {
      const by = p.off - start;
      if (p.by !== by) {
        p.by = by;
        p.at = p.cues.map((c) => Object.assign({}, c, { start: c.start + by, end: c.end + by }));
      }
      return p.at;
    });
  }

  /**
   * The stream's start for a film taken up in the middle, or null. All pieces have to be equally long,
   * and the first one that came has to be the one the video was in, numbered from 0 or from 1: lines in
   * the wrong place are worse than none.
   */
  function startOf(g, list) {
    if (!g.seen) return null;
    const [a, za] = list[0];
    const [b, zb] = list[list.length - 1];
    const step = (zb.off - za.off) / (b - a);
    // The start is `a` steps back, so a small difference counts that many times: half a second at most.
    const slack = Math.min(0.05, (0.5 * (b - a)) / a);
    if (step < 1 || list.some(([n, p]) => Math.abs(p.off - za.off - step * (n - a)) > slack)) return null;
    const [first] = g.list.keys();
    const k = Math.floor(g.seen.t / step);
    const into = g.seen.t - k * step;
    // Near the end of a piece players ask for the next one; seen late, the video may have run on into another.
    if (into > step - 0.3 || (g.seen.late && into < 1)) return null;
    const base = first - k;
    return base === 0 || base === 1 ? za.off - step * (a - base) : null;
  }

  /**
   * Do the lines of each piece count from its own start? Then none starts later than a piece is long,
   * also in the pieces further on: at least two of those have to show it, with a line that is in no
   * other piece (one that hangs over, or a sign that stays up, is in every piece it shows in).
   */
  function fromZero(pieces, long) {
    const key = (c) => c.start + '|' + c.text;
    const seen = new Map();
    for (const p of pieces) for (const k of new Set(p.cues.map(key))) seen.set(k, (seen.get(k) || 0) + 1);
    if (pieces.some((p) => p.cues.some((c) => c.start > long + 0.5))) return false;
    return pieces.filter((p) => p.off - pieces[0].off > long * 1.5 && p.cues.some((c) => seen.get(key(c)) === 1)).length >= 2;
  }

  /** Lines of another piece were added to a track: put all of them where they belong. */
  function place(t, key) {
    const all = t && t.id === 'net:' + key && placed(key);
    if (!all) return;
    t.cues = all;
    Tracks.put({ id: t.id, cues: [], append: true });
  }

  // Below this many letters a detected language is a guess (CLD reads "(MUSIC PLAYING)" as Samoan).
  const SHORT_SAMPLE = 300;
  const letters = (s) => (s.match(/\p{L}/gu) || []).length;

  async function guessLang(url, cues) {
    const fromUrl = SL.langFromUrl(url);
    const sample = cues
      .slice(0, 80)
      .map((c) => c.text)
      .join('\n');
    if (fromUrl && letters(sample) < SHORT_SAMPLE) return fromUrl;
    const det = await SL.detectLang(sample);
    if (det && det.pct >= 60 && letters(sample) >= 40) return det.lang;
    if (fromUrl) return fromUrl;
    if (det) return det.lang;
    return SL.scriptGuess(sample) || '';
  }

  /** A subtitle file captured from the network. */
  async function fromCapture(url, text, hint = {}) {
    let cues;
    try {
      cues = SL.parse.parseAny(text);
    } catch {
      cues = [];
    }
    const mapped = SL.parse.vttOffset(text) != null;
    if (!cues.length && !mapped) return null;
    const key = groupKey(url, cues.length ? cues : [{ start: 0, end: 0 }]); // a piece where nothing is said still tells the time
    if (mapped || groups.has(key)) notePiece(key, url, text, cues);
    if (!cues.length) return null;
    const gen = Tracks.gen;
    const whole = hint.source === 'track';
    const told = hint.lang || (await plainLang(key, cues));
    if (Tracks.gen !== gen) return null; // the video changed meanwhile
    const existing = Tracks.get(trackIdFor(key, cues, told, whole));
    if (existing) {
      Tracks.put({ id: existing.id, cues, append: true });
      place(existing, key);
      // A stream's first segments may hold a few short lines: guess again once there is enough text.
      if (existing.guessFrom && letters(existing.cues.slice(0, 80).map((c) => c.text).join(' ')) >= SHORT_SAMPLE) {
        existing.guessFrom = 0;
        const lang = await guessLang(url, existing.cues);
        if (lang && lang !== existing.lang && Tracks.get(existing.id) === existing) {
          existing.lang = lang;
          if (/^[^·]*· /.test(existing.label)) existing.label = SL.langName(lang) + existing.label.slice(existing.label.indexOf(' ·'));
          Tracks.put({ id: existing.id, cues: [], append: true });
        }
      }
      return existing;
    }
    const page = SL.pageKey ? SL.pageKey() : '';
    const lang = hint.lang ? SL.normLang(hint.lang) : await guessLang(url, cues);
    if (Tracks.gen !== gen || (SL.pageKey && SL.pageKey() !== page)) return null; // the video changed meanwhile
    let host = '';
    try {
      host = new URL(url, location.href).hostname.replace(/^www\./, '');
    } catch {}
    const made = Tracks.put({
      id: trackIdFor(key, cues, told || (letters(cues.map((c) => c.text).join(' ')) >= SHORT_SAMPLE ? lang : ''), whole), // (asked again: two files may come at once)
      lang,
      label: hint.label || (lang ? SL.langName(lang) : 'Subtitles') + (host ? ' · ' + host : ''),
      source: hint.source || 'network',
      url,
      cues,
      append: true, // another segment of this group may have landed while the language was guessed
    });
    place(made, key);
    if (!hint.lang && made && letters(cues.slice(0, 80).map((c) => c.text).join(' ')) < SHORT_SAMPLE) made.guessFrom = cues.length;
    return made;
  }

  async function fromFile(name, text) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    const cues = SL.parse.parseAny(text, ['vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'xml'].includes(ext) ? (ext === 'xml' || ext === 'dfxp' ? 'ttml' : ext) : null);
    if (!cues.length) throw new Error('No subtitles found in ' + name);
    const lang = await guessLang(name, cues);
    return Tracks.put({ id: 'file:' + name + ':' + cues.length, lang, label: name, source: 'file', cues });
  }

  // ------------------------------------------------------------ sentences over several lines
  const ENDS = /[.!?…。！？｡؟۔।]["'”’»)\]」』]*\s*$/u;
  const unspaced = (t) => /[぀-ヿ㐀-鿿가-힯฀-๿]/u.test(t);

  /**
   * The lines made from the sound that are one sentence with line i: [first, last]. Lines cut from
   * the same sentence share a sid (made-lines.js). Without one, a line goes on in the next when it
   * doesn't end like a sentence and the voice goes straight on; four lines at most then, as Chrome's
   * speech recognition writes no full stops at all.
   */
  function sentenceLines(cues, i) {
    const size = (c) => c.text.length * (unspaced(c.text) ? 2.5 : 1);
    const goesOn = (a, b) => {
      if (!a || !b || (a.voice != null && b.voice != null && a.voice !== b.voice)) return false;
      if (a.sid != null && b.sid != null) return a.sid === b.sid;
      return !ENDS.test(a.text) && b.start - a.end < 0.9 && b.start > a.start - 0.1;
    };
    let a = i;
    let b = i;
    let room = 260 - size(cues[i]);
    // (counted from the sentence's start, so each of its lines finds the same ones)
    while (a > 0 && i - a < 7 && goesOn(cues[a - 1], cues[a])) a--;
    if (cues[a].sid == null) {
      let n = 0;
      let sum = 0;
      for (let k = a; k <= i; k++) {
        sum += size(cues[k]);
        if (++n > 4 || sum > 260) {
          a = k;
          n = 1;
          sum = size(cues[k]);
        }
      }
      room = 260 - sum;
    }
    while (b < cues.length - 1 && goesOn(cues[b], cues[b + 1])) {
      room -= size(cues[b + 1]);
      if (cues[a].sid == null ? b - a >= 3 || room < 0 : b - a >= 7) break;
      b++;
    }
    return [a, b];
  }

  /** Is b the same thing being said as a, some words further? (Recognizers still change words here and there.) */
  function growsFrom(a, b) {
    const w = (t) => {
      const s = t.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
      return unspaced(s) ? [...s.replace(/\s+/g, '')] : s.split(/\s+/).filter(Boolean);
    };
    const x = w(a);
    const y = w(b);
    const n = Math.min(x.length, y.length);
    if (!n) return false;
    const has = new Set(y.slice(0, n + 2));
    return x.slice(0, n).filter((t) => has.has(t)).length >= n * 0.6;
  }
  /** How much is said: words, or every two signs of a language without spaces. */
  const amount = (t) => (unspaced(t) ? Math.round([...t].filter((c) => /[\p{L}\p{N}]/u.test(c)).length / 2) : t.split(/\s+/).filter(Boolean).length);

  SL.Tracks = Tracks;
  SL.sentenceLines = sentenceLines;
  SL.growsFrom = growsFrom;
  SL.amountSaid = amount;
  SL.trackFromCapture = fromCapture;
  SL.trackFromFile = fromFile;
  SL.guessTrackLang = guessLang;
})(typeof globalThis !== 'undefined' ? globalThis : self);
