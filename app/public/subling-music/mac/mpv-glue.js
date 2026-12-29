/* Subling for the Mac — the bridge between Subling's player and mpv, the player inside Harbor.
 *
 * Runs in the content scripts' world of the overlay page (mac/web/overlay.html), after
 * content/reader.js and before content/main.js. The Mac app (mac/Sources) talks to mpv over its
 * IPC socket and to this file through the `mpv` message handler; nothing in the extension's own
 * files knows about mpv:
 *
 *  - the page's <video> becomes a stand-in for mpv's picture: currentTime, paused, playbackRate,
 *    duration, play(), pause() and the media events follow mpv, and changes go back to it, so the
 *    player (content/player.js) works as on any site with a video;
 *  - the subtitle files mpv has loaded (Harbor's addon and OpenSubtitles files) become tracks, and
 *    a subtitle inside the video file becomes a track that fills in as its lines play (mpv gives
 *    each line's exact start and end);
 *  - card pictures and audio come from the video file itself (SL.mediaHost, used by player.js);
 *  - the app asks where the pointer is: over Subling's line, bar or card the overlay takes the
 *    click, anywhere else the click goes to Harbor underneath.
 *
 * A song in Apple Music or Cider goes the same way, with the cover for a picture and its synced
 * lyrics for the subtitles ('art', 'lyrics'), in a window of its own.
 *
 * App → page: __slMpv.recv(message), messages { t: 'state' | 'media' | 'tracks' | 'sub' | 'rect' | 'idle' | 'art' | 'lyrics' }.
 * Page → app: webkit.messageHandlers.mpv.postMessage({ op, … }) → the app's answer (a promise).
 */
(function (g) {
  'use strict';
  const SL = g.SL;
  if (!SL || g.__slMpv) return;
  const H = g.__slHandlers && g.__slHandlers.mpv;
  if (!H) return;

  const post = (op, data) => {
    try {
      return Promise.resolve(H.postMessage(Object.assign({ op }, data || {})));
    } catch (e) {
      return Promise.reject(e);
    }
  };

  // ------------------------------------------------------------------ the site
  // One "site": the overlay page, whatever video Harbor plays. Its key (SL.pageKey) is the page's
  // ?m= part, set per video below, so bookmarks, progress and the recap belong to that video.
  const HOST = g.__SL_HOST || {}; // { name, top, framed, oneBar } where another app runs this page (host/)
  const SITE = { id: 'mpv', name: HOST.name || 'Harbor', host: /^$/, hide: [], dom: [] };
  if (SL.sites) {
    SL.sites.SITES.unshift(SITE);
    SL.sites.detect = () => SITE;
  }
  const VIDEO_HINT = 'Pick a subtitle track in Harbor (the CC button under the video), in the language you learn. Subling adds the translation.';
  let hint = VIDEO_HINT;
  Object.defineProperty(SL, 'siteHint', {
    configurable: true,
    get: () => () => hint,
    set() {}, // main.js sets its own: Harbor's wording wins
  });

  // ------------------------------------------------------------------ mpv's clock
  const st = {
    media: null, // { id, title, duration, w, h }
    time: 0, // seconds, at `at` (performance.now)
    at: performance.now(),
    skew: 0, // a little slower while mpv reports a time behind ours (never step back for small drift)
    paused: true,
    speed: 1,
    duration: NaN,
    seeking: false,
    ended: false,
    w: 1920,
    h: 1080,
  };
  // What the page changed itself wins over older reports from mpv for a moment.
  const hold = { paused: 0, speed: 0, seek: 0 };

  function now() {
    if (st.paused || st.seeking || !st.media) return st.time;
    const t = st.time + ((performance.now() - st.at) / 1000) * st.speed * (1 + st.skew);
    return isFinite(st.duration) && st.duration > 0 ? Math.min(t, st.duration) : t;
  }
  function rebase(t) {
    st.time = Math.max(0, t);
    st.at = performance.now();
    st.skew = 0;
  }

  // Inside Spotify the page is a frame with no address to change: the player asks here (main.js).
  let here = 'subling://app/mac/overlay.html';
  if (HOST.framed) SL.hereHref = () => here;

  let video = null;
  const fire = (type) => {
    if (video) video.dispatchEvent(new Event(type));
  };

  function seek(t) {
    if (!isFinite(t)) return;
    t = Math.max(0, isFinite(st.duration) && st.duration > 0 ? Math.min(t, st.duration - 0.05) : t);
    rebase(t);
    st.ended = false;
    st.seeking = true;
    hold.seek = performance.now() + 2500;
    fire('seeking');
    fire('timeupdate');
    post('seek', { time: t }).catch(() => {});
    clearTimeout(seek.timer);
    seek.timer = setTimeout(seekDone, 2500); // mpv said nothing: carry on anyway
  }
  function seekDone() {
    clearTimeout(seek.timer);
    hold.seek = 0;
    if (!st.seeking) return;
    st.seeking = false;
    st.at = performance.now();
    fire('seeked');
    fire('timeupdate');
  }

  function setPaused(p) {
    if (!st.media) return;
    hold.paused = performance.now() + 900;
    if (st.paused === p) return;
    rebase(now());
    st.paused = p;
    if (!p) st.ended = false;
    fire(p ? 'pause' : 'play');
    if (!p) fire('playing');
    post('pause', { on: p }).catch(() => {});
    repulse();
  }

  function setSpeed(r) {
    if (!isFinite(r) || r <= 0) return;
    if (music) return; // no player of songs has a speed: the lines would run away from the song
    r = Math.min(16, Math.max(0.1, r));
    hold.speed = performance.now() + 900;
    if (Math.abs(r - st.speed) < 1e-3) return;
    rebase(now());
    st.speed = r;
    fire('ratechange');
    post('speed', { value: r }).catch(() => {});
  }

  // ------------------------------------------------------------------ the stand-in <video>
  function patch(v) {
    const def = (k, get, set) => {
      try {
        Object.defineProperty(v, k, { configurable: true, enumerable: true, get, set: set || (() => {}) });
      } catch {}
    };
    def('currentTime', now, (t) => seek(+t));
    def('duration', () => st.duration);
    def('paused', () => st.paused);
    def('ended', () => st.ended);
    def('seeking', () => st.seeking);
    def('readyState', () => (st.media ? 4 : 0));
    def('networkState', () => (st.media ? 1 : 0));
    def('videoWidth', () => (st.media ? st.w : 0));
    def('videoHeight', () => (st.media ? st.h : 0));
    def('playbackRate', () => st.speed, (r) => setSpeed(+r));
    def('defaultPlaybackRate', () => 1);
    def('currentSrc', () => (st.media ? 'mpv:' + st.media.id : ''));
    def('src', () => (st.media ? 'mpv:' + st.media.id : ''));
    // No captureStream: the picture and sound come from the file (SL.mediaHost below).
    def('captureStream', () => undefined);
    def('mozCaptureStream', () => undefined);
    v.play = () => {
      setPaused(false);
      return Promise.resolve();
    };
    v.pause = () => setPaused(true);
    v.load = () => {};
    video = v;
  }

  function findVideo() {
    const v = document.getElementById('mpv');
    if (v && v !== video) patch(v);
    return v;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', findVideo, { once: true });
  else findVideo();

  // timeupdate while playing, like a real video (4 a second, on the pulse below).
  function beatTime() {
    if (video && st.media && !st.paused && !st.seeking) {
      if (isFinite(st.duration) && st.duration > 0 && now() >= st.duration - 0.05 && !st.ended) {
        st.ended = true;
        fire('ended');
      }
      fire('timeupdate');
    }
  }

  // ------------------------------------------------------------------ subtitles
  // Tracks wanted for this video, put again if the page's navigation check cleared them.
  let wanted = new Map(); // id → track spec
  let live = null; // { id, lang, label } the subtitle inside the file, filled in as it plays

  async function makeTrack(t) {
    let cues = [];
    try {
      cues = SL.parse.parseAny(t.text || '');
    } catch {}
    cues = cues.filter((c) => c && c.text && isFinite(c.start));
    if (!cues.length) return null;
    let lang = SL.normLang(t.lang || '');
    if (!lang || lang === 'und') lang = (await SL.guessTrackLang(t.title || '', cues).catch(() => '')) || '';
    // Harbor names some subtitle files after the whole release ("Parasite · BluRay REMUX · 2160p…"):
    // those read as the language and the track's number instead.
    const name = SL.langName(lang) || 'Subtitles';
    const own = t.title && t.title.length <= 40 && !(st.media.title && t.title.startsWith(st.media.title));
    const label = own ? `${t.title}${lang && !t.title.includes(name) ? ' · ' + name : ''}` : `${name} #${t.key}`;
    return { id: 'mpv:' + st.media.id + ':' + t.key, lang, label, source: 'file', cues };
  }

  async function onTracks(m) {
    if (!st.media || m.media !== st.media.id) return;
    const next = new Map();
    for (const t of m.list || []) {
      const id = 'mpv:' + st.media.id + ':' + t.key;
      const have = wanted.get(id);
      if (have) {
        next.set(id, have);
        continue;
      }
      if (!t.text) continue;
      const tr = await makeTrack(t);
      if (!st.media || m.media !== st.media.id) return;
      if (tr) next.set(id, tr);
    }
    wanted = next;
    // The subtitle mpv shows that has no file (inside the video): lines as they play.
    const sel = m.liveKey ? (m.list || []).find((t) => t.key === m.liveKey) : null;
    if (sel) {
      const id = 'mpv:' + st.media.id + ':live:' + sel.key;
      if (!live || live.id !== id) live = { id, lang: SL.normLang(sel.lang || ''), label: `${sel.title || SL.langName(sel.lang) || 'Subtitles'} (from the video, fills in as it plays)`, cues: [] };
    } else live = null;
    ensureTracks();
  }

  function ensureTracks() {
    if (!st.media || !SL.Tracks) return;
    for (const t of wanted.values()) if (!SL.Tracks.get(t.id)) SL.Tracks.put(Object.assign({}, t, { cues: t.cues.slice() }));
    if (live && live.cues.length && !SL.Tracks.get(live.id)) SL.Tracks.put({ id: live.id, lang: live.lang, label: live.label, source: 'track', cues: live.cues.slice() });
  }

  function onSub(m) {
    if (!live || !st.media || m.media !== st.media.id) return;
    const text = SL.parse.cleanText(String(m.text || ''));
    if (!text || !isFinite(m.start)) return;
    const end = isFinite(m.end) && m.end > m.start ? m.end : m.start + 4;
    const cue = { start: +m.start, end, text };
    if (live.cues.some((c) => Math.abs(c.start - cue.start) < 0.05 && c.text === cue.text)) return;
    live.cues.push(cue);
    live.cues.sort((a, b) => a.start - b.start || a.end - b.end);
    const first = live.cues.length === 1;
    const tr = SL.Tracks.put({ id: live.id, lang: live.lang, label: live.label, source: 'track', cues: [cue], append: true });
    if ((first || live.cues.length === 4) && !live.lang) {
      SL.guessTrackLang('', live.cues).then((l) => {
        if (l && live && !live.lang) {
          live.lang = l;
          tr.lang = SL.normLang(l);
          SL.Tracks.emit();
        }
      });
    }
    if (SL.player) SL.player.render(true);
  }

  // ------------------------------------------------------------------ pictures and sound for cards
  // player.js asks SL.mediaHost before trying the video element: the frame and the audio of a line
  // are cut from the file Harbor plays (by the app, with the ffmpeg Harbor ships), so the video
  // never has to jump back and play the line again.
  SL.mediaHost = {
    name: HOST.name || 'Harbor',
    async frame(time, maxW) {
      const r = await post('frame', { time: Math.max(0, time), maxW: maxW || 640 });
      if (!r || !r.data) throw new Error((r && r.error) || 'no picture');
      return r.data;
    },
    async audio(start, end) {
      if (music) throw new Error((HOST.name ? 'Songs' : 'Songs from Apple Music') + ' are protected, so the card gets the cover and the line without the sound.');
      const r = await post('audio', { start: Math.max(0, start), end });
      if (!r || !r.data) throw new Error((r && r.error) || 'no audio');
      return { data: r.data, ext: r.ext || 'ogg' };
    },
  };

  // ------------------------------------------------------------------ songs (Apple Music, Cider)
  // A song is a "video" with no picture: the cover shows instead (mac/web/overlay.html #art) and
  // its synced lyrics (LRC, from LRCLIB through the app) are the subtitle track.
  let music = false;

  /** LRC ("[01:02.50] line", several stamps per line allowed) → cues; a line ends where the next
   * starts (an empty line ends the one before: an instrumental gap), at most 10 s on screen. Lines with
   * the same time are sung together. Word times ("<01:02.50>Hola <01:03.10>mundo") → cue.words. When most
   * lines have one and the same time, that is no time at all: []. */
  function parseLrc(text, duration) {
    const stamps = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const times = [];
      let rest = raw;
      let m;
      while ((m = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/.exec(rest))) {
        times.push(+m[1] * 60 + parseFloat(m[2].replace(':', '.')));
        rest = rest.slice(m[0].length);
      }
      if (!times.length) continue; // [ar:], [ti:] and other tags, or no stamp
      // "v2: line": the other voice of a duet (AppleLyrics.swift), on the other side.
      const voice = /^\s*v(\d+):\s*/.exec(rest);
      if (voice) rest = rest.slice(voice[0].length);
      const { line, words } = wordTimes(rest);
      for (const t of times) {
        const by = t - times[0]; // (a repeated line: the words' times are those of the first place)
        const mine = words && words.map(([p, ...w]) => [p, ...w.map((x) => +(x + by).toFixed(3))]);
        stamps.push({ t, text: line, r: !!voice && voice[1] === '2', words: mine });
      }
    }
    stamps.sort((a, b) => a.t - b.t);
    const sung = stamps.filter((x) => x.text);
    const same = new Map();
    for (const x of sung) same.set(x.t, (same.get(x.t) || 0) + 1);
    const most = Math.max(0, ...same.values());
    if (most > 2 && most > sung.length / 2) return [];
    const cues = [];
    for (let i = 0; i < stamps.length; i++) {
      const s = stamps[i];
      if (!s.text || /^[♪♫\s]*$/.test(s.text)) continue;
      const next = stamps.slice(i + 1).find((x) => x.t > s.t);
      let end = next ? next.t : isFinite(duration) && duration > s.t ? duration : s.t + 6;
      const w = s.words;
      const last = w && w[w.length - 1];
      // In order and in the line's own time, or not at all.
      const right = !!w && w.every((x, k) => (k ? x[1] >= w[k - 1][1] && (x[2] == null || (x[2] >= w[k - 1][1] && x[2] <= x[1])) : x[1] >= s.t - 1)) && last[1] <= end + 1 && last[1] - s.t < 60 && last[1] > w[0][1];
      // (a line whose words go on for longer than ten seconds stays for them)
      end = Math.min(end, Math.max(s.t + 10, right ? last[1] + (last[0] === s.text.length ? 0 : 2) : 0));
      if (end - s.t < 0.3) end = s.t + 0.3;
      const cue = { start: s.t, end, text: s.text };
      if (right) {
        cue.words = w;
        const done = w[w.length - 1];
        if (done[0] === s.text.length && end - done[1] > 0.8 && done[1] - s.t >= 0.3) cue.end = done[1];
      }
      if (s.r) cue.side = 'r';
      cues.push(cue);
    }
    return cues;
  }

  /** "<00:05.00>Luna <00:06.00>lenta" → the line, and [[place in it, time], …] (or null). A third number
   * is when the word before it ended, where that is said ("Luna<00:05.50> <00:06.00>lenta"). */
  function wordTimes(raw) {
    const clean = (s) => (SL.parse && SL.parse.cleanText ? SL.parse.cleanText(s.trim()) : s.trim());
    const mark = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g;
    const line = clean(raw.replace(mark, '').replace(/\s+/g, ' '));
    const words = [];
    let before = '';
    let from = 0;
    for (const m of raw.matchAll(mark)) {
      before += raw.slice(from, m.index);
      from = m.index + m[0].length;
      const had = clean(before.replace(/\s+/g, ' '));
      if (!line.startsWith(had)) return { line, words: null };
      const p = had.length + (line[had.length] === ' ' && /^\s|\s$/.test(before.slice(-1) + raw.slice(from, from + 1)) ? 1 : 0);
      const t = +m[1] * 60 + parseFloat(m[2].replace(':', '.'));
      const same = words.length && words[words.length - 1][0] === p ? words.pop() : null; // (the last word's end, then this one's start)
      const ended = same && words.length && same[1] < t ? (same[2] == null ? same[1] : same[2]) : null;
      words.push(ended == null ? [p, t] : [p, t, ended]);
    }
    return { line, words: words.length ? words : null };
  }

  /** LRC without its times and tags. */
  const bare = (lrc) => lrc.replace(/\[\d{1,3}:\d[^\]]*\]|<\d{1,3}:\d[^>]*>/g, '').replace(/^\s*(\[[a-z]+:[^\]]*\]|[♪♫\s]+)\s*$/gim, '').replace(/^\s*v\d+:\s*/gm, '');

  /** Lyrics with no times: the lines spread over the song by their length (a little left free for
   * the intro and the end). A guess, and said to be one; the whole text is in the list either way. */
  function spreadLines(text, duration) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => (SL.parse && SL.parse.cleanText ? SL.parse.cleanText(l.trim()) : l.trim()))
      .filter((l) => l && !/^\[[^\]]*\]$/.test(l)); // [Chorus]
    if (!lines.length) return [];
    const len = isFinite(duration) && duration > 0 ? duration : lines.length * 4;
    const from = Math.min(15, len * 0.07);
    const room = len * 0.95 - from;
    const weight = (l) => 12 + Math.min(60, l.length);
    const total = lines.reduce((n, l) => n + weight(l), 0);
    let t = from;
    return lines.map((l) => {
      const start = t;
      t += (weight(l) / total) * room;
      return { start, end: t, text: l, guess: true };
    });
  }

  // Under the artist: the lines' times are a guess for this song.
  function guess(on) {
    guessing = !!on;
    artNote();
  }
  // What there is to say about a song stands under its name, where it covers no line.
  let guessing = false;
  let other = null; // { media, langs, names }: its lyrics are in another language than the one learned
  function artNote() {
    const g2 = document.querySelector('#art .g');
    if (!g2) return;
    const all = guessing ? ['No timings for this song, so the line is a guess'] : [];
    const want = SL.S && SL.S.targetLang;
    if (other && st.media && other.media === st.media.id && want && !other.langs.some((l) => SL.sameLang(l, want))) all.push(`This song is in ${other.names}. You are learning ${SL.langName(want)}.`);
    const text = all.join(' · ');
    if (g2.textContent === text) return;
    g2.textContent = text;
    applyLayout();
  }
  SL.isSong = () => music;
  SL.songNote = (langs, names) => {
    if (!music || !st.media) return false;
    other = { media: st.media.id, langs, names };
    artNote();
    return true;
  };

  // The whole lyrics, not just the line: the subtitle browser opens by itself for songs, docked at
  // the right of the window, the cover beside it. Closing it is remembered (and opening it again).
  const PANEL_PREF = 'sl-music-lyrics-list';
  let panelAuto = null; // the song the list was opened for
  let panelSeen = false; // the list was open (so a close now is the person's)
  function lyricsListWanted() {
    try {
      return localStorage.getItem(PANEL_PREF) !== 'off';
    } catch {
      return true;
    }
  }
  // The list's title says what it holds.
  function titleList() {
    const p = SL.player;
    const t = p && p.panel && p.panel.querySelector('.ph strong');
    if (t) t.textContent = music ? 'Lyrics' : 'Subtitles';
    if (p && p.panel) p.panel.setAttribute('aria-label', music ? 'Lyrics' : 'Subtitle browser');
  }

  function openLyricsList() {
    const p = SL.player;
    if (HOST.name || layoutPref().lay === 'flow') return; // (there it opens when asked for) all the lyrics are there already
    if (!music || !p || !st.media || panelAuto === st.media.id || !lyricsListWanted()) return;
    panelAuto = st.media.id;
    if (!p.panelOpen) p.togglePanel(true);
  }
  function followLyricsList() {
    const p = SL.player;
    if (p && p.panel && !!music !== (p.panel.getAttribute('aria-label') === 'Lyrics')) titleList();
    if (!music || !p) return;
    if (p.panelOpen) {
      if (!panelSeen) {
        panelSeen = true;
        try {
          localStorage.setItem(PANEL_PREF, 'on');
        } catch {}
      }
    } else if (panelSeen) {
      panelSeen = false;
      try {
        localStorage.setItem(PANEL_PREF, 'off');
      } catch {}
    }
    layoutMusic();
  }

  // Where the line sits in the lyrics window: its own choice, apart from film subtitles (those keep
  // subtitleX / subtitleBottom). x: the line's centre, b: its middle from the bottom, % of the room.
  const LAYOUTS = {
    flow: { x: 50, b: 50, maxW: 90, scale: 1.4 }, // all the lyrics, moving with the song (flow.js)
    below: { x: 50, b: 17, maxW: 90, scale: 1.15 },
    above: { x: 50, b: 81, maxW: 90, scale: 1.15 },
    beside: { x: 73, b: 50, maxW: 48, scale: 1.15 },
    big: { x: 50, b: 55, maxW: 92, scale: 1.8 },
  };
  const LAYOUT_PREF = 'sl-music-layout'; // { lay, moved: { <layout>: { x, b, mid } } } (dragged lines)
  const CTL_H = 76; // the controls' height (overlay.html #ctl)
  let mbar = null; // the bar of the other apps (bar.js); the Mac has the one in overlay.html
  const ctlH = () => (mbar ? mbar.height() : CTL_H);
  /** Which layout, and translations or not, on the buttons. */
  function showChosen() {
    if (mbar) return mbar.sync();
    const p = layoutPref();
    const box = document.getElementById('ctl');
    if (!box) return;
    box.querySelectorAll('[data-lay]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lay === p.lay)));
    const b = box.querySelector('[data-song=tr]');
    b.hidden = p.lay !== 'flow';
    b.setAttribute('aria-pressed', String(p.tr !== false));
  }
  let pref = null;
  function layoutPref() {
    if (pref) return pref;
    try {
      pref = JSON.parse(localStorage.getItem(LAYOUT_PREF) || 'null');
    } catch {}
    if (!pref || !Object.hasOwn(LAYOUTS, pref.lay)) pref = { lay: 'flow', moved: {} };
    if (!pref.moved || typeof pref.moved !== 'object') pref.moved = {};
    // A saved place off the screen (or none at all): the line is back in its usual one.
    const on = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
    for (const [lay, at] of Object.entries(pref.moved)) {
      if (!at || !on(at.x) || !on(at.b)) delete pref.moved[lay];
      else at.b = Math.min(90, at.b);
    }
    // In Spotify and in the Windows app the lines glide unless that is turned off; on the Mac as the system says.
    if (!/^(?:system|on|off)$/.test(pref.glide)) pref.glide = HOST.name ? 'on' : 'system';
    if (!pref.v) {
      // Chosen before the flowing lyrics were there: they are the usual look now.
      pref.lay = 'flow';
      pref.v = 2;
    }
    if (HOST.name && pref.v < 3) {
      // Before 2.84 a one-line layout could be got into there and not out of: once back to all the lyrics.
      pref.lay = 'flow';
      pref.v = 3;
    }
    if (HOST.name && pref.v < 4) {
      // The Windows app of 2.84.0 wrote "as the system says" by itself, with any layout: not a choice.
      if (!SL.look && pref.glide === 'system') pref.glide = 'on';
      pref.v = 4;
    }
    return pref;
  }
  function saveLayout() {
    try {
      localStorage.setItem(LAYOUT_PREF, JSON.stringify(pref));
    } catch {}
    if (SL.look && lastRect) placeVideo(lastRect, Math.max(0, lastDock)); // (there the bar goes with the layout)
    else applyLayout();
  }
  // ---- what the lyrics have a choice of their own for, whatever videos do (player.js asks here)
  // New words are marked and nouns have their gender's colour unless someone turned that off here;
  // "Mark new words" and the settings' "Learning status colours" are one switch over the lyrics.
  const marksOn = () => layoutPref().marks !== false && !!(SL.S && SL.S.colorWords);
  function choose(o) {
    Object.assign(layoutPref(), o);
    saveLayout();
    if (o.marks && SL.S && !SL.S.colorWords) SL.setSettings({ colorWords: true });
    const p = SL.player;
    if (!p) return;
    if ('gender' in o) p.render(true);
    if (p.sheetOpen) p.syncSheet();
  }
  const HERE = SL.look ? 'Pier' : 'The music player';
  const lyricSet = {
    get: (key) => (key === 'genderColors' ? layoutPref().gender !== false : key === 'colorWords' && HOST.name ? marksOn() : undefined),
    set(key, v) {
      if (key === 'genderColors') choose({ gender: !!v });
      else if (key === 'colorWords' && HOST.name) choose({ marks: !!v });
      else return false;
      return true;
    },
    /** No box lies behind the flowing lines: the shade is how dark the cover behind them is. */
    shade(on, v) {
      v = on ? Math.min(1, Math.max(0, v)) : 0;
      const k = !HOST.name && layoutPref().lay !== 'flow' ? 1 : v <= 0.74 ? 1.3 - (0.3 * v) / 0.74 : 1 - (v - 0.74) * 1.4;
      document.body.style.setProperty('--shk', k.toFixed(3));
    },
    /** What can't be done with a song, and why. */
    why: {
      speed: `${HERE} can’t change the speed of a song.`,
      skip: 'A song can only jump ahead, not play faster.',
      slow: 'A song can’t be slowed down. Playing the line again.',
      clips: SL.look ? 'Cards made from a song have no sound.' : '',
    },
  };
  SL.lyricSet = () => (music ? lyricSet : null);
  function setLayout(lay) {
    if (!LAYOUTS[lay]) return;
    const p = layoutPref();
    if (p.lay === lay) delete p.moved[lay]; // chosen again: the line back to its usual place
    const was = p.lay;
    p.lay = lay;
    if (lay !== 'flow') p.one = lay; // what "One line" goes back to
    saveLayout();
    if (was === lay) return;
    // The list beside the cover holds the same lines: not next to the flowing ones.
    if (lay === 'flow') closeLyricsList();
    else if (was === 'flow') {
      panelAuto = null;
      openLyricsList();
    }
  }
  function closeLyricsList() {
    panelSeen = false; // closed by the layout, not by the person: not remembered
    if (SL.player && SL.player.panelOpen) SL.player.togglePanel(false);
  }
  const WIDE = HOST.name ? 900 : 760; // from here on the cover stands beside the flowing lyrics
  const HEAD_H = 128;
  /** The cover and the names in one row above the flowing lyrics: a narrow view that is high enough. */
  const headed = (w) => !!HOST.name && layoutPref().lay === 'flow' && w < WIDE && !!lastRect && lastRect.h - ctlH() >= 460;
  function applyLayout() {
    const art = document.getElementById('art');
    if (!music || !art) {
      SL.linePos = null;
      if (SL.Flow) SL.Flow.set(null);
    } else {
      const p = layoutPref();
      const w = lastRect ? lastRect.w - Math.max(0, lastDock) : 900;
      const lay = p.lay === 'beside' && w < 520 ? 'below' : p.lay; // no room for two columns
      const own = p.moved[lay];
      // Flowing, with the cover on the left where there is room for both.
      const wide = lay === 'flow' && w >= WIDE;
      const usual = wide ? Object.assign({}, LAYOUTS.beside, { scale: 1.4 }) : LAYOUTS[lay];
      const at = Object.assign({ mid: true }, usual, own);
      SL.linePos = Object.assign({}, at, {
        set(x, b, mid) {
          if (x == null) delete p.moved[lay];
          else p.moved[lay] = { x, b, mid };
          saveLayout();
        },
      });
      art.dataset.lay = lay === 'flow' && !wide ? 'flow-only' : lay;
      art.classList.toggle('head', headed(w));
      const L = usual;
      art.style.setProperty('--nx', L.x + '%');
      art.style.setProperty('--nb', L.b + '%');
      art.style.setProperty('--nw', L.maxW + '%');
      if (lastRect) art.style.setProperty('--top', lastRect.y + 'px');
    }
    if (SL.player && SL.player.stage) {
      SL.player.stage.classList.toggle('in-window', !!music);
      SL.player.stage.classList.toggle('spot', !!music && !!SL.look);
      SL.player.stage.classList.toggle('bare', !!music && !!HOST.name);
      SL.player.stage.classList.toggle('marks', layoutPref().marks !== false); // (plain words otherwise, bar.js)
      SL.player.stage.classList.toggle('no-sec', !!music && layoutPref().tr === false);
    }
    if (SL.player && SL.player.applyStyle) SL.player.applyStyle();
    if (music && art && SL.Flow) {
      const w = lastRect ? lastRect.w - Math.max(0, lastDock) : 900;
      const h = lastRect ? lastRect.h - ctlH() : 560;
      const wide = w >= WIDE;
      const head = headed(w);
      const room = wide ? w * 0.53 : w * 0.92;
      const most = HOST.name ? Math.max(54, h * 0.055) : 54;
      const fs = Math.max(20, Math.min(most, room * 0.082, h * 0.085)) * ((SL.S && SL.S.subtitleScale) || 1);
      SL.Flow.set(layoutPref().lay === 'flow' ? { w: Math.round(room) + 'px', fs, top: head ? HEAD_H : 0, bottom: wide || head ? 0 : SL.look ? (art.querySelector('.g').textContent ? 34 : 0) : 50, tr: layoutPref().tr !== false, glide: layoutPref().glide } : null);
      showChosen();
    }
    fitLine();
  }

  // One line at a time, and a very long one: smaller, until it stands between what is above and below.
  let fitted = '';
  let fitWatch = null;
  let fitStage = null;
  function fitLine() {
    const stage = music && HOST.name && SL.player && SL.player.stage;
    const subs = stage && stage.querySelector('.sl-subs');
    if (!subs) return;
    if (fitStage !== stage) {
      fitStage = stage;
      if (fitWatch) fitWatch.disconnect();
      // (told before the new line is painted: it is never seen too big)
      fitWatch = new MutationObserver(() => fitLine());
      fitWatch.observe(subs, { childList: true, characterData: true, subtree: true });
    }
    if (layoutPref().lay === 'flow') return;
    const around = ['.cover', '.t', '.a', '.g'].map((q) => document.querySelector('#art ' + q)).filter(Boolean).map((e) => e.getBoundingClientRect());
    const is = [around.map((r) => Math.round(r.top) + ' ' + Math.round(r.height)).join(), subs.textContent, layoutPref().lay, layoutPref().tr, stage.style.cssText, g.innerWidth, g.innerHeight, ctlH(), lastDock, JSON.stringify(layoutPref().moved)].join('|');
    if (is === fitted) return;
    fitted = is;
    subs.style.fontSize = '';
    if (stage.classList.contains('dragging') || subs.classList.contains('dragging')) return;
    const first = subs.getBoundingClientRect();
    if (!first.height) return;
    const mid = first.top + first.height / 2;
    const tb = stage.querySelector('.tb');
    let top = tb && tb.getClientRects().length ? tb.getBoundingClientRect().bottom + 6 : 8;
    let low = g.innerHeight - ctlH() - 6;
    if (!layoutPref().moved[layoutPref().lay])
      for (const r of around) {
        if (!r.height || r.right < first.left || r.left > first.right) continue;
        if (r.bottom <= mid) top = Math.max(top, r.bottom + 6);
        else if (r.top >= mid) low = Math.min(low, r.top - 6);
      }
    const room = 2 * Math.min(mid - top, low - mid);
    for (let k = 0.92; k > 0.3 && room > 40 && subs.getBoundingClientRect().height > room; k *= 0.92) subs.style.fontSize = `calc(var(--fs)*${k.toFixed(3)})`;
  }

  // The song's controls: previous, play or pause, next, and where in the song it is.
  const clock = (t) => (isFinite(t) && t >= 0 ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : '0:00');
  let scrub = false; // the position is being dragged
  function showControls() {
    const box = music && document.getElementById('ctl');
    if (!box) return;
    box.querySelector('.play').classList.toggle('on', !st.paused);
    const r = box.querySelector('input');
    const len = isFinite(st.duration) ? st.duration : 0;
    const t = scrub ? (r.value / 1000) * len : now();
    if (!scrub) r.value = len ? Math.round((t / len) * 1000) : 0;
    r.style.setProperty('--p', r.value / 10 + '%');
    r.setAttribute('aria-valuetext', clock(t) + ' of ' + clock(len));
    box.querySelector('.now').textContent = clock(t);
    box.querySelector('.len').textContent = clock(len);
  }
  function pressed(e, box) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.song === 'library' || b.dataset.song === 'home') post(b.dataset.song).catch(() => {});
    else if (b.dataset.song === 'tr') {
      layoutPref().tr = layoutPref().tr === false;
      saveLayout();
    } else if (b.dataset.song === 'play') setPaused(!st.paused);
    else if (b.dataset.song) post('skip', { to: b.dataset.song }).catch(() => {});
    else if (b.dataset.lay) {
      // Alone on show (a narrow window): on to the next one.
      const all = [...box.querySelectorAll('[data-lay]')];
      const alone = all.filter((x) => x.getClientRects().length).length === 1;
      setLayout(alone ? all[(all.indexOf(b) + 1) % all.length].dataset.lay : b.dataset.lay);
    }
    showControls();
  }
  function bindControls() {
    const art = document.getElementById('art');
    const box = document.getElementById('ctl');
    if (!art || !box) return;
    box.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) e.preventDefault(); // no focus left on it (Space would press it again)
    });
    if (HOST.name && SL.MusicBar) {
      mbar = SL.MusicBar({
        framed: !!HOST.framed,
        oneBar: !!HOST.oneBar,
        post: (op, data) => void post(op, data || {}).catch(() => {}),
        pref: layoutPref,
        setLayout,
        choose,
        marks: marksOn,
        pressed,
        paused: () => !music || st.paused,
        relayout: () => lastRect && placeVideo(lastRect, Math.max(0, lastDock)),
      });
      if (lastRect) placeVideo(lastRect, Math.max(0, lastDock));
      showChosen();
    } else box.addEventListener('click', (e) => pressed(e, box));
    const r = box.querySelector('input');
    r.addEventListener('input', () => {
      scrub = true;
      showControls();
    });
    r.addEventListener('change', () => {
      scrub = false;
      if (isFinite(st.duration)) seek((r.value / 1000) * st.duration);
      r.blur(); // Subling's keys work again
      showControls();
    });
    // The window moves with the pointer from anywhere that is not a button, a line or a list. From
    // the first few pixels on, so a click there still is a click.
    let from = null;
    document.addEventListener('mousedown', (e) => {
      from = music && e.button === 0 && e.target.closest && !e.target.closest('button, input') && (art.contains(e.target) || e.target === document.body || e.target === document.documentElement) ? e : null;
    });
    document.addEventListener('mouseup', () => (from = null));
    document.addEventListener('mousemove', (e) => {
      if (!from || !(e.buttons & 1)) return (from = null);
      if (Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < 3) return;
      from = null;
      post('dragWindow').catch(() => {});
    });
    // Like Music: Space plays or pauses, ⌘← / ⌘→ go to the previous / next song. Never while
    // typing (a card's fields), and never a key the card or the lines already used.
    document.addEventListener('keydown', (e) => {
      const mac = !HOST.name || /Mac/.test(navigator.platform); // (Spotify runs on Macs too)
      const mod = mac ? e.metaKey : e.ctrlKey;
      const other = mac ? e.ctrlKey : e.metaKey;
      if (!music || e.defaultPrevented || e.isComposing || other || e.altKey || (SL.isTyping && SL.isTyping(e))) return;
      const on = (SL.look || HOST.name) && SL.root ? SL.root().activeElement || document.activeElement : null; // (the player's buttons, or the bar's)
      if (e.key === ' ' && on && on.matches && on.matches('button:focus-visible')) return; // Space presses it
      if (e.key === ' ' && !mod && !e.shiftKey) {
        e.preventDefault();
        setPaused(!st.paused);
        showControls();
      } else if (mod && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        post('skip', { to: e.key === 'ArrowRight' ? 'next' : 'prev' }).catch(() => {});
      }
    });
  }
  // The picture (the cover) and the line take the room left of the docked list.
  let lastRect = null;
  let lastDock = -1;
  function dockWidth() {
    const p = SL.player;
    return music && p && p.panelOpen && p.panel && p.panel.classList.contains('docked') ? p.panel.getBoundingClientRect().width : 0;
  }
  function layoutMusic(force) {
    const d = Math.round(dockWidth());
    if (!force && d === lastDock) return;
    lastDock = d;
    const art = document.getElementById('art');
    if (art) art.style.right = d + 'px';
    if (lastRect) placeVideo(lastRect, d);
  }
  function placeVideo(m, d) {
    if (mbar) {
      mbar.fit(Math.max(0, m.w - (d || 0)));
      mbar.dock(d || 0);
    }
    const v = findVideo();
    if (!v) return;
    const s = v.style;
    s.left = m.x + 'px';
    s.top = m.y + 'px';
    s.width = Math.max(0, m.w - (d || 0)) + 'px';
    s.height = Math.max(0, m.h - (music ? ctlH() : 0)) + 'px';
    applyLayout();
    if (SL.player) SL.player.position(); // with the video, not a frame after it
    if (SL.player && d !== undefined) SL.player.render(true);
  }

  function onArt(m) {
    music = !!m.music;
    SL.dock = music ? { min: 640, room: 300 } : null;
    document.body.classList.toggle('music', music);
    const box = document.getElementById('art');
    if (!box) return;
    box.hidden = !music;
    applyLayout();
    if (lastRect && music) placeVideo(lastRect, Math.max(0, lastDock));
    if (!music) {
      hint = VIDEO_HINT;
      if (SL.player && SL.player.panelOpen && panelAuto) SL.player.togglePanel(false);
      panelAuto = null;
      layoutMusic(true);
      return;
    }
    const t = box.querySelector('.t');
    const a = box.querySelector('.a');
    if (t) t.textContent = m.title || '';
    if (a) a.textContent = [m.artist, SL.look ? '' : m.source].filter(Boolean).join(' · ');
    const img = box.querySelector('.cover');
    const bg = box.querySelector('.bg');
    if (m.image) {
      const url = 'data:image/jpeg;base64,' + m.image;
      if (img) {
        img.src = url;
        img.hidden = false;
      }
      if (bg) bg.style.backgroundImage = `url("${url}")`;
    } else if (img && (m.image === '' || !img.src)) {
      // '': this song has none, so not the last one's either (until that is known, the last one stays).
      img.hidden = true;
      img.removeAttribute('src');
      if (bg) bg.style.backgroundImage = '';
    }
  }

  // What is said beside the cover isn't said a second time over the lines.
  function noted() {
    const n = document.querySelector('#art .note');
    if (HOST.name && SL.player && SL.player.stage) SL.player.stage.classList.toggle('noted', !!(music && n && n.textContent));
  }

  async function onLyrics(m) {
    if (!st.media || m.media !== st.media.id) return;
    const note = document.querySelector('#art .note');
    const say = (text) => {
      hint = text;
      if (note) note.textContent = text;
      noted();
    };
    if (m.state === 'looking') return say('Looking for the lyrics…');
    let text = String(m.plain || '');
    let guessed = !m.lrc && m.state === 'plain' && !!text;
    guess(guessed);
    if (!m.lrc && !guessed) {
      wanted = new Map();
      return say(m.state === 'offline' ? 'The lyrics sites aren’t answering. Subling keeps trying.' : 'No lyrics for this song anywhere Subling looks.');
    }
    let cues = guessed ? [] : parseLrc(m.lrc, st.duration);
    if (!cues.length && !guessed && m.lrc) {
      // Times that are none (every line at 0:00): the lines with their times as a guess.
      text = text.trim() || bare(m.lrc);
      guessed = !!text.trim();
      guess(guessed);
    }
    if (guessed) cues = spreadLines(text, st.duration);
    if (!cues.length) return say('No lyrics for this song anywhere Subling looks.');
    say('');
    let lang = (await SL.guessTrackLang(m.title || '', cues).catch(() => '')) || '';
    lang = SL.normLang(lang);
    if (!st.media || m.media !== st.media.id) return;
    const id = 'mpv:' + st.media.id + ':lyrics';
    wanted = new Map([[id, { id, lang, label: `Lyrics${lang ? ' · ' + SL.langName(lang) : ''} (${m.source || 'LRCLIB'}${guessed ? ', times are a guess' : ''})`, source: 'file', cues }]]);
    const had = SL.Tracks.get(id);
    if (had && JSON.stringify(had.cues) !== JSON.stringify(cues)) SL.Tracks.remove(id);
    ensureTracks();
    if (SL.player) SL.player.render(true);
    setTimeout(openLyricsList, 300);
  }

  // ------------------------------------------------------------------ messages from the app
  function onMedia(m) {
    const changed = !st.media || st.media.id !== m.id;
    st.media = { id: m.id, title: m.title || '' };
    st.duration = isFinite(m.duration) && m.duration > 0 ? +m.duration : NaN;
    if (m.w > 0 && m.h > 0) {
      st.w = m.w;
      st.h = m.h;
    }
    document.title = m.title || (HOST.name ? 'Subling: lyrics' : 'Harbor');
    if (!changed) return;
    if (mbar) mbar.closeMenu();
    wanted = new Map();
    live = null;
    rebase(isFinite(m.time) ? m.time : 0);
    st.paused = m.paused !== false;
    st.ended = false;
    st.seeking = false;
    here = 'subling://app/mac/overlay.html?m=' + encodeURIComponent(m.id);
    try {
      history.replaceState(null, '', location.pathname + '?m=' + encodeURIComponent(m.id));
    } catch {}
    findVideo();
    ['emptied', 'loadstart', 'durationchange', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough'].forEach(fire);
    if (!st.paused) {
      fire('play');
      fire('playing');
    }
  }

  /** The song was moved by someone else: what waits for a jump hears of it. */
  function jumpedTo() {
    fire('seeking');
    fire('seeked');
  }

  function onState(m) {
    if (!st.media) return;
    const t = performance.now();
    if (isFinite(m.duration) && m.duration > 0 && m.duration !== st.duration) {
      st.duration = +m.duration;
      fire('durationchange');
    }
    if (typeof m.speed === 'number' && t > hold.speed && Math.abs(m.speed - st.speed) > 1e-3) {
      rebase(now());
      st.speed = m.speed;
      fire('ratechange');
    }
    if (typeof m.paused === 'boolean' && t > hold.paused && m.paused !== st.paused) {
      const moved = music && isFinite(m.time) && t > hold.seek && Math.abs(m.time - now()) > 1.2;
      rebase(isFinite(m.time) ? m.time : now());
      st.paused = m.paused;
      if (moved) jumpedTo();
      fire(m.paused ? 'pause' : 'play');
      if (!m.paused) fire('playing');
    }
    if (m.restart) seekDone(); // mpv finished a seek (ours or Harbor's)
    if (isFinite(m.time) && t > hold.seek) {
      const pred = now();
      const d = m.time - pred;
      if (st.paused || Math.abs(d) > 0.6) {
        // Harbor seeked, or paused somewhere: follow at once.
        // (A song stopped at a line and moved while it stands still is a jump too: the play modes stop
        // at that line again.)
        const jumped = st.paused ? music && Math.abs(d) > 1.2 : Math.abs(d) > 0.6;
        rebase(m.time);
        if (jumped) jumpedTo();
      } else if (d >= 0) {
        rebase(m.time);
      } else {
        // Our clock ran ahead a little: run slower until mpv catches up (no step back).
        st.time = pred;
        st.at = t;
        st.skew = Math.max(-0.5, d / 0.5);
      }
    }
    if (m.eof && !st.ended) {
      st.ended = true;
      fire('ended');
    }
  }

  function onRect(m) {
    lastRect = { x: m.x, y: m.y, w: m.w, h: m.h };
    placeVideo(lastRect, Math.round(dockWidth()));
    if (SL.player && SL.player.panelOpen) SL.player.dock(); // the window changed size: dock or lie over
  }

  function onIdle() {
    onArt({ music: false });
    if (!st.media) return;
    st.media = null;
    st.paused = true;
    wanted = new Map();
    live = null;
    fire('pause');
    fire('emptied');
    try {
      history.replaceState(null, '', location.pathname);
      here = 'subling://app/mac/overlay.html';
    } catch {}
  }

  // Is the pointer over something of Subling's (its line, bar, buttons, card, panels)?
  function hit(x, y) {
    let el = null;
    try {
      const root = SL.root && SL.hostEl && SL.hostEl() ? SL.root() : null;
      el = root ? root.elementFromPoint(x, y) : null;
    } catch {}
    return !!(el && el !== SL.hostEl() && el.getRootNode && SL.isOurs && SL.isOurs(el));
  }

  // The pointer moved over the video while the overlay lets clicks through: the page sees no
  // mouse events then, so the bar's wake-up and hover lookups get one made here.
  let lastMove = { x: -1, y: -1 };
  function onMouse(m) {
    const over = hit(m.x, m.y);
    if (m.x !== lastMove.x || m.y !== lastMove.y) {
      lastMove = { x: m.x, y: m.y };
      if (!over && !m.inside) {
        // Pointer over Harbor's own controls: nothing to wake.
      } else if (!over) {
        try {
          const target = video || document.body;
          target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true, clientX: m.x, clientY: m.y }));
        } catch {}
      }
    }
    return over;
  }

  // ------------------------------------------------------------------ the pulse
  // One timer for the clock's timeupdate, the tracks, the lyrics list and the song's controls, and
  // only while there is something to keep up: 4 a second while something plays on screen, a little
  // slower while paused, once a second out of sight while playing (history and minutes go on), and
  // none at all while nothing is loaded or a paused page is hidden. Saves the Mac's battery.
  let pulseTimer = null;
  let pulseEvery = 0;
  function pulse() {
    beatTime();
    ensureTracks();
    followLyricsList();
    artNote();
    noted();
    fitLine();
    if (mbar) mbar.sync();
    showControls();
  }
  function repulse() {
    const hidden = document.visibilityState === 'hidden';
    const playing = !!st.media && !st.paused;
    const want = !st.media ? 0 : hidden ? (playing ? 1000 : 0) : playing ? 250 : music ? 400 : 1000;
    if (want === pulseEvery) return;
    pulseEvery = want;
    clearInterval(pulseTimer);
    pulseTimer = want ? setInterval(pulse, want) : null;
    if (want) pulse();
  }
  document.addEventListener('visibilitychange', repulse);

  const hostTop = HOST.top || 0;
  let fitPage = () => {};
  const api = {
    recv(m) {
      const r = api.take(m);
      if (m && m.t !== 'mouse' && m.t !== 'status' && m.t !== 'lines') repulse();
      return r;
    },
    take(m) {
      if (!m || !m.t) return null;
      switch (m.t) {
        case 'media':
          onMedia(m);
          return true;
        case 'state':
          onState(m);
          return true;
        case 'tracks':
          onTracks(m);
          return true;
        case 'sub':
          onSub(m);
          return true;
        case 'rect':
          onRect(m);
          return true;
        case 'idle':
          onIdle();
          return true;
        case 'art':
          onArt(m);
          return true;
        case 'lyrics':
          onLyrics(m);
          return true;
        case 'tint': {
          // The window's colours from the song's cover (CoverTint.swift), dark enough for white text.
          const ok = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
          if (ok(m.top) && ok(m.bottom)) {
            document.body.style.setProperty('--tint1', m.top);
            if (SL.look) document.body.style.setProperty('--dim', m.dim || '.42');
            document.body.style.setProperty('--tint2', m.bottom);
          }
          return true;
        }
        case 'bar': // the player's own bar came or went
          if (mbar) mbar.setOne(m.on);
          if (lastRect) placeVideo(lastRect, Math.max(0, lastDock));
          return true;
        case 'full': // the app's answer: the view fills the screen, or does no longer
          if (!HOST.framed) HOST.top = m.on ? 0 : hostTop;
          else if (m.top != null) HOST.top = m.top;
          if (mbar) mbar.setFull(m.on);
          if (HOST.name) fitPage();
          return true;
        case 'outside': // a press in the app around this page
          if (mbar) mbar.away();
          return true;
        case 'hostkey': // Escape or F, pressed while the app around this page had the keyboard
          return !!mbar && mbar.key(m.key);
        case 'mouse':
          return onMouse(m);
        case 'key':
          // A key pressed while Harbor had the keyboard and the app passed it on (see the app's
          // key settings): delivered to the page as if typed over the video.
          try {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: m.key, code: m.code || '', shiftKey: !!m.shift, altKey: !!m.alt, bubbles: true, composed: true, cancelable: true }));
          } catch {}
          return true;
        case 'status':
          // What the overlay shows about itself, for the app's menu.
          return {
            media: st.media && st.media.title,
            tracks: SL.Tracks ? SL.Tracks.list().map((t) => ({ id: t.id, lang: t.lang, label: t.label, lines: t.cues.length })) : [],
            player: !!SL.player,
            music,
          };
        case 'lines': {
          // The song's lines with their times and translations so far, for the mini lyrics (MiniLyrics.swift).
          const pl = SL.player;
          const p = music && pl && pl.primary && pl.primary();
          if (!p || !st.media) return null;
          const one = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
          return { media: st.media.id, lines: p.cues.map((c) => [c.start, c.end, one(pl.cueText(c)), one(pl.translationFor(c))]) };
        }
      }
      return null;
    },
  };
  api._parseLrc = parseLrc; // for tests
  api._spreadLines = spreadLines;
  Object.defineProperty(g, '__slMpv', { value: api });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindControls, { once: true });
  else bindControls();
  // Where no app says how big the picture is, it is this page below its title bar.
  if (HOST.name) {
    // (inside Spotify a list of songs may stand at the left: look.js, player.js)
    const left = () => (SL.look && SL.look.left) || 0;
    fitPage = () => g.innerWidth > 0 && api.recv({ t: 'rect', x: left(), y: HOST.top || 0, w: Math.max(0, g.innerWidth - left()), h: Math.max(0, g.innerHeight - (HOST.top || 0)) });
    g.addEventListener('resize', fitPage);
    if (!HOST.framed) g.addEventListener('blur', () => mbar && mbar.closeMenu());
    fitPage();
  }
  post('ready', {}).catch(() => {});
})(typeof globalThis !== 'undefined' ? globalThis : self);
