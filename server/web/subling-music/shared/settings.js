/* Subling — settings defaults, storage helpers and small utilities. */
(function (g) {
  const SL = (g.SL = g.SL || {});
  const api = g.chrome || g.browser;

  function guessNative() {
    try {
      const nav = g.navigator && (g.navigator.language || '');
      const n = SL.normLang ? SL.normLang(nav) : 'en';
      return n || 'en';
    } catch {
      return 'en';
    }
  }

  const DEFAULTS = {
    enabled: true,
    renderMode: 'full', // full | light (light: no word colouring on pages, no readings, no background translation prefetch)
    theme: 'auto', // auto | light | dark — popup, settings and library pages
    accent: 'blue', // buttons, links and highlights: blue | teal | orange | red | graphite (SL.ACCENTS)
    onboarded: false,
    targetLang: 'es',
    nativeLang: guessNative() === 'es' ? 'en' : guessNative(),
    // Saved learning pairs, like a language course: the language sheet switches between them in one tap.
    // Every pair you use is added (writeSettings). Synced, and Pier's apps read and write the same list.
    langPresets: [], // [{ target, native }]
    langPairTimes: {}, // when each pair was saved or removed (langPairLog), so sync merges them one by one

    // Subtitles on video sites
    subsEnabled: true,
    translationMode: 'show', // show | known (blurred on lines whose every word you know) | blur | hide
    translationSource: 'auto', // auto (official track first) | machine | track
    showRomanization: false,
    showReadings: true, // furigana / pinyin above words
    toneColors: true, // Chinese characters and pinyin in their tone's colour (only ever in Chinese; content/presets.js)
    toolbarPinned: false, // the lock on the bar: it stays on screen while the video plays (this device only)
    toolbar: 'top', // the bar at the top of the video: top | folded (a small tab) | hidden. Owner 2026-12-07 evening asked for it (the bottom bar removed that morning stays gone)
    barPins: [], // not used since 2.83.2, the bar has every button again; kept because devices with 2.82 or 2.83 share it by sync
    cornerButton: true, // small Subling button in the video's top-right corner on hover; opens the video settings panel
    playMode: 'default', // default | primed | reading | listening | hybrid | showOnPause | focus1t | custom
    // playMode 'custom': each part of the auto-pause behaviour picked by hand (player.js CUSTOM_DEFAULT)
    customMode: { pauseBefore: false, beforeShow: 'target', pauseAfter: true, hidePlaying: false, showOnPause: false, onlyI1: false },
    skipSilence: 'off', // off | 2 | 4 | 6 | 8 | jump — speed through stretches with no subtitles
    stripBrackets: false, // remove [music], (laughs), ♪ … from subtitles
    hideTarget: false,
    hideSecondary: false,
    secondaryScale: 1,
    subShade: true,
    subShadeOpacity: 0.74,
    wordGlosses: 'none', // none | unknown | all — small translation under (or above) words in the subtitle
    glossPosition: 'below', // below | above — where the word translations go
    genderColors: 'none', // none | color — colour nouns by grammatical gender where known
    wordFamilies: true, // forms of a word share its status (comer known → comes, comemos known)
    hoverLookup: false, // open the lookup card on hover instead of click
    hoverLookupUnknownOnly: false,
    pauseOnLookup: true,
    resumeAfterLookup: true,
    autoLookupOnPause: false, // look up the first unknown word when the video pauses
    unpauseAfter: 0, // seconds; 0 = stay paused (auto-pause modes)
    arrowKeys: true, // ← → ↓ ↑ work like A D S W while subtitles are on
    subtitleScale: 1,
    subtitleBottom: 9, // % from the bottom of the video
    subtitleX: 50, // % from the left of the video to the line's centre (drag the line to move it)
    hideNativeSubs: true,
    autoPause: false,
    pauseOnHover: true,
    colorWords: true,
    highlightStyle: 'underline', // underline | text | background
    colorNew: '#4ea1ff',
    colorLearning: '#ffb02e',
    showComprehension: true,
    subtitleDelay: 0, // seconds, + means later
    secondaryDelay: 0, // seconds, the translation line's own timing on top of subtitleDelay
    hideSubsUntilHover: false,
    madeEngine: 'auto', // subtitles made from the sound (docs/MADE-SUBTITLES.md): auto | mac | chrome | ai — what listens
    madeSites: [], // hosts where they start by themselves on a video without subtitles
    madeLive: '', // …and on live streams everywhere: 'on' | 'off' | '' (not chosen: on)
    madeNot: [], // hosts, and channels ('twitch:name'), where madeLive doesn't
    madeAutoLang: true, // a stream in another language you study is heard, shown and looked up in that language (this tab only)
    madeHints: true, // give the recognizer the stream's own words (game, title, channel, chat) so names come out right
    madeLines: 'two', // lines made live: two (the last one and the one being said) | one
    madeDraftTranslation: true, // a quick translation while a line is still being said
    madeSecondPass: true, // the AI model (if downloaded) corrects lines another engine finished
    madeVoices: false, // a colour for each voice
    madeDelay: 0, // seconds a live stream is held back so its lines are ready when they are said; 0: not chosen (liveSubs.delay), -1: off
    madeTranscripts: true, // keep the text of streams to read later (shared/transcripts.js; this computer only)
    madeFixes: {}, // words corrected by hand: { lang: { 'twitch:<channel>' | '*': { heard: right } } } (content/fixes.js)
    slang: true, // slang and gaming words explained (bg/slang.js)
    chatLookup: true, // words in Twitch chat can be clicked (content/chat.js)

    // Lookups
    lookupTrigger: 'click', // click | hover
    dictGoogle: true,
    dictWiktionary: true,
    dictJisho: true,
    exTatoeba: true,
    exGoogle: true,
    exHistory: true,
    translator: 'google', // google | deepl | libre | mymemory
    deeplKey: '',
    libreUrl: '',
    libreKey: '',
    ttsOnLookup: false,
    ttsVoice: '',
    ttsRate: 1,
    externalLinks: true,

    // Any web page
    pageLookup: true, // Shift + hover / Alt + click on any page
    pageLookupKey: 'Shift',
    pageHighlight: false,

    // Anki (AnkiConnect)
    // Subling's own cards (docs/CARDS.md)
    ankiUse: 'auto', // send cards to Anki: 'auto' = when this browser has reached Anki once, 'on', 'off'
    cardsNewPerDay: 20,
    badgeDue: true, // the toolbar button shows how many cards are due for review
    cardsAutoplay: true, // play the line's audio when a card is shown
    cardsKnown: true, // a card's word becomes Known once you remember it 3 weeks out (its interval reaches 21 days)
    cardsRetain: 0.9, // FSRS: the share of cards you remember when they come back (0.85 fewer reviews, 0.95 more)
    cardsFront: 'read', // the front of a studied card: 'read' (the line written), 'listen' (heard first, text on the back), 'say' (the meaning first, you say the line), 'gap' (type the missing word) or 'mix' (a different one each review)
    ankiUrl: 'http://127.0.0.1:8765',
    ankiKey: '',
    ankiDeck: 'Subling',
    ankiDeckByLang: {}, // { lang: deck } — deck chosen per learning language; falls back to ankiDeck
    ankiWordCard: false, // also make a word (vocabulary) card from each note
    ankiModel: 'Subling Sentence',
    ankiFieldMap: null, // null = built-in note type; otherwise { field: source }
    ankiTags: 'subling',
    ankiScreenshot: true,
    ankiAudio: true,
    ankiWordAudio: true,
    ankiAudioPad: 0.25, // seconds of audio around the line (older setting; the two below win when set)
    ankiAudioPadStart: null, // seconds kept before the line; null = ankiAudioPad
    ankiAudioPadEnd: null, // seconds kept after the line; null = ankiAudioPad
    ankiAllowDuplicates: false,
    ankiImageWidth: 640,
    markLearningOnAdd: true,
    cardsFromLearning: false, // marking a word Learning makes its card, text only (on for new installs: bg/background.js)
    firstVideo: false, // the first video says what to do (content/first.js); on for new people only, off once its first line showed
    ankiTabAudio: true,
    cardsNoRewind: true, // a card made just after its line played takes its sound and picture from what played (content/tape.js), without moving the video

    // Shortcuts (single keys, ignored while typing)
    // Keys (single key, or "Shift+K" / "Alt+ArrowRight"). Status keys 1–4 / U T K I are fixed.
    keyPrev: 'a',
    keyReplay: 's',
    keyNext: 'd',
    keyLoop: 'o', // loop the line until pressed again (not L: YouTube's 10 s forward)
    keySlow: 'Shift+S', // replay the line slower
    keyDictate: 'h', // dictation: hear the line with its text hidden, type it, Enter checks
    keyShadow: 'p', // shadowing: hear the line, say it the same way (recorded), compare (not J: YouTube's 10 s back)
    loopGap: 1, // seconds of quiet between two passes of a looped line (time to say it back)
    slowRate: 0.7, // speed of the slower replay
    goalMinutes: 15, // daily goal: minutes of watching a day (0 = off)
    syncWatching: 0, // with sync on, the last videos show on your other devices too: 0 = never chosen, which is on; above 0 when it was turned on (ms), below 0 when it was turned off (patched, SL.watchingOn)
    lobbyAuto: false, // Key words before you watch opens by itself at the start of a new video (it is always in the video settings)
    videoRecap: true, // a short recap when a video ends: minutes, words looked up and marked, cards; practice the words
    keyAddLine: 'q', // one-key card
    keyCreator: 'e', // open the card editor
    keyBookmark: 'b',
    keySubs: 'r', // show/hide all Subling subtitles
    keyTarget: 'w', // show/hide the learning-language line (Shift+W: the translation)
    keyTranscript: 'g', // subtitle browser
    keyCopy: 'c',
    keyNextUnknown: 'n',
    keyPick: 'z', // pick a word of the line with the keyboard: ← → move, Enter looks it up, Esc leaves
    keyTranslation: 'x', // translation show / blur / hide
    keyPlayMode: 'v', // cycle play modes
    keyKnownLine: 'Shift+K',
    keyAutoPause: '', // replaced by play modes; kept for old settings
    keySeek: 'Alt+ArrowRight', // ±5 s with Alt+←/→

    disabledSites: [],
    // Word level per language ({ es: 3 }): the most common words of each level count as known for
    // underlines, word translations and % understood, without being marked (SL.WORD_LEVELS).
    // Owner 2026-12-08, after Language Reactor: pick a level on a graph instead of a test.
    knownLevel: {},
  };

  // Word levels: how many of a language's most common words count as known at each (0 = none).
  const WORD_LEVELS = [0, 250, 1000, 2500, 5000, 10000];
  /** How many of the most common words of lang count as known with settings S. */
  const levelWords = (S, lang) => {
    const l = S && S.knownLevel && S.knownLevel[SL.normLang(lang)];
    return WORD_LEVELS[Math.max(0, Math.min(WORD_LEVELS.length - 1, Math.round(+l || 0)))];
  };

  // Play modes (settings.playMode) for the popup and the settings page: the same list as the in-video
  // panel (content/player.js MODES, which sets SL.PLAY_MODES again in pages with a video). [value, name, what it does]
  const PLAY_MODES = [
    ['default', 'Normal', 'Subtitles play along with the video.'],
    ['primed', 'Translation first', 'Stops before each line showing only the translation, then plays it.'],
    ['reading', 'Read first', 'Stops before each line so you can read it, then plays it.'],
    ['listening', 'Listen first', 'Subtitles stay hidden while a line plays, then it stops and shows them.'],
    ['hybrid', 'Stop after lines', 'Stops after each line with the subtitles showing.'],
    ['newWords', 'Stop at new words', 'Plays on through lines you know; stops after a line with a new or learning word.'],
    ['showOnPause', 'Subtitles on pause', 'Subtitles show only while the video is paused.'],
    ['focus1t', 'One new word', 'Shows only lines with exactly one new word, and replays them once.'],
    ['custom', 'Custom', 'Pick each part yourself.'],
  ];

  // Built-in Anki fields and where their contents come from.
  const ANKI_SOURCES = [
    ['Sentence', 'sentenceHtml'],
    ['SentenceTranslation', 'sentenceTranslation'],
    ['Word', 'word'],
    ['Reading', 'readingFurigana'],
    ['Definition', 'definition'],
    ['Image', 'image'],
    ['SentenceAudio', 'sentenceAudio'],
    ['WordAudio', 'wordAudio'],
    ['Source', 'source'],
    ['Notes', 'notes'],
    ['WordCard', 'wordCard'],
  ];

  const SOURCE_LABELS = {
    '': '(leave empty)',
    word: 'Word',
    lemma: 'Base form of the word',
    reading: 'Reading / romanization',
    readingFurigana: 'Reading in Anki furigana format (食[た]べる)',
    sentence: 'Sentence (plain)',
    sentenceHtml: 'Sentence (word in bold)',
    sentenceCloze: 'Sentence (cloze {{c1::word}})',
    sentenceTranslation: 'Sentence translation',
    definition: 'Definition',
    wordTranslation: 'Word translation (short)',
    wordAudio: 'Word audio',
    sentenceAudio: 'Sentence audio',
    image: 'Screenshot',
    source: 'Source (title + time + link)',
    url: 'Page link',
    notes: 'Notes',
    wordCard: '“1” when “Also make a word card” is on',
  };

  /** Anki deck for a learning language: its own deck if set, else the default deck. */
  /** Stable key for "the same video" across visits: YouTube video id, Netflix title id, else origin + path. */
  function videoKey(url) {
    try {
      const u = new URL(url);
      const h = u.hostname.replace(/^www\.|^m\./, '');
      if (h === 'youtu.be') return 'yt:' + u.pathname.slice(1);
      if (/youtube\.com$/.test(h)) {
        const v = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/) || [])[1];
        if (v) return 'yt:' + v;
      }
      if (/netflix\.com$/.test(h)) {
        const m = u.pathname.match(/\/watch\/(\d+)/);
        if (m) return 'nf:' + m[1];
      }
      return u.origin + u.pathname.replace(/\/+$/, '');
    } catch {
      return String(url || '');
    }
  }

  function deckFor(s, lang) {
    s = s || DEFAULTS;
    const byLang = s.ankiDeckByLang || {};
    const l = SL.normLang ? SL.normLang(lang || s.targetLang) : lang || s.targetLang;
    return String(byLang[l] || '').trim() || String(s.ankiDeck || '').trim() || 'Subling';
  }

  // ---------- one-time migrations of stored settings ----------
  // storage.sync.settingsVersion (beside `settings`) says which ones already ran.
  //  1 — round 2 saved toolbar 'auto' for everyone; the owner removed the bar (2026-12-07), so those
  //      become 'hidden'. Someone who picks 'auto' or 'always' again afterwards keeps it.
  //  2 — the bar comes back at the top of the video (owner, 2026-12-07 evening): the old bottom
  //      bar's values ('hidden', 'auto', 'always') give way to the new default 'top'.
  const SETTINGS_VERSION = 2;
  const MIGRATIONS = [
    null,
    (st) => {
      if (st.toolbar === 'auto') delete st.toolbar;
    },
    (st) => {
      if (['hidden', 'auto', 'always'].includes(st.toolbar)) delete st.toolbar;
    },
  ];

  /** Apply the migrations newer than `from` to a stored settings object (in place). */
  function migrateStored(st, from) {
    for (let v = (from || 0) + 1; v <= SETTINGS_VERSION; v++) if (MIGRATIONS[v]) MIGRATIONS[v](st);
    return st;
  }

  let migrated = null; // promise, once per context
  function migrate() {
    if (migrated) return migrated;
    migrated = (async () => {
      const ver = await api.storage.sync.get('settingsVersion');
      const from = Number(ver && ver.settingsVersion) || 0;
      if (from >= SETTINGS_VERSION) return;
      const res = (await api.storage.sync.get('settings')) || {};
      const st = Object.assign({}, res.settings || {});
      migrateStored(st, from);
      // getSettings (and so every setSettings) waits for this, so writes in this context come after it
      if (JSON.stringify(st) === JSON.stringify(res.settings || {})) await api.storage.sync.set({ settingsVersion: SETTINGS_VERSION });
      else await api.storage.sync.set({ settings: st, settingsVersion: SETTINGS_VERSION });
    })().catch(() => {
      migrated = null;
    });
    return migrated;
  }

  async function getSettings() {
    await migrate();
    const res = await api.storage.sync.get('settings');
    return Object.assign({}, DEFAULTS, res.settings || {});
  }

  // ---------- writing them ----------
  // One write at a time: overlapping calls merge in order instead of overwriting each other, and
  // those that came while one was being written go together in the next.
  const queue = []; // [{ patch, done, fail }]
  let writing = false;
  function writeSettings(patch) {
    return new Promise((done, fail) => {
      queue.push({ patch, done, fail });
      if (!writing) writeQueue();
    });
  }
  async function writeQueue() {
    writing = true;
    await null; // (what is asked for in the same moment goes together)
    while (queue.length) await settle(queue.splice(0));
    writing = false;
  }
  async function settle(jobs) {
    try {
      const next = await writeJobs(jobs);
      for (const j of jobs) j.done(Object.assign({}, next));
    } catch (e) {
      // One change too big for the storage must not take the others with it.
      if (jobs.length > 1 && tooBig(e)) for (const j of jobs) await settle([j]);
      else for (const j of jobs) j.fail(e);
    }
  }

  // Chrome refuses the write after 120 in a minute, and an item over 8 KB (all settings are one).
  const errText = (e) => String((e && e.message) || e);
  const tooOften = (e) => /WRITE_OPERATIONS_PER_MINUTE/i.test(errText(e));
  const tooBig = (e) => /quota/i.test(errText(e)) && !/WRITE_OPERATIONS/i.test(errText(e));
  const WAITS = [2, 4, 8, 16, 16, 16]; // seconds; together a little more than that minute

  async function writeJobs(jobs) {
    for (let i = 0; ; i++) {
      let next = await getSettings();
      for (const j of jobs) next = patched(next, typeof j.patch === 'function' ? j.patch(next) : j.patch);
      try {
        return Object.assign({}, DEFAULTS, await store(next));
      } catch (e) {
        if (!tooOften(e) || i >= WAITS.length) throw e;
        await sleep(WAITS[i] * 1000);
        jobs.push(...queue.splice(0));
      }
    }
  }

  /** Save them: only values that differ from the defaults (keeps sync small), and no null for a
   *  setting this version doesn't know (resetSettings). Returns what was stored. */
  async function store(next) {
    const s = {};
    for (const k of Object.keys(next)) {
      if (JSON.stringify(next[k]) !== JSON.stringify(DEFAULTS[k]) && (next[k] !== null || hasOwn(DEFAULTS, k))) s[k] = next[k];
    }
    try {
      await api.storage.sync.set({ settings: s });
      return s;
    } catch (e) {
      const less = tooBig(e) && madeRoom(s);
      if (!less) throw e;
      await api.storage.sync.set({ settings: less });
      return less;
    }
  }

  /** The bytes the settings take there, counted as Chrome does (its JSON writes "<" as \u003C). */
  const storedSize = (s) => new TextEncoder().encode('settings' + JSON.stringify(s).replace(/[<\u2028\u2029]/g, '------')).length;

  /** Settings too big to save, with only as much taken out as makes them fit, of what can be
   *  spared: first the times of removed pairs, then corrected words, the oldest first. Null when
   *  that isn't enough: sites, keys, languages and everything else are never dropped. */
  function madeRoom(settings) {
    const max = api.storage.sync.QUOTA_BYTES_PER_ITEM || 8192;
    const s = JSON.parse(JSON.stringify(settings));
    const full = () => storedSize(s) > max;
    if (!full()) return null; // refused for something else
    const log = isObj(s.langPairTimes) ? s.langPairTimes : {};
    const gone = Object.keys(log).filter((k) => Array.isArray(log[k]) && !log[k][0]).sort((a, b) => (log[a][1] || 0) - (log[b][1] || 0));
    while (full() && gone.length) delete log[gone.shift()];
    // (the longest list first, as content/fixes.js does)
    const fixes = isObj(s.madeFixes) ? s.madeFixes : {};
    while (full()) {
      let big = null;
      for (const by of Object.values(fixes)) if (isObj(by)) for (const m of Object.values(by)) if (isObj(m) && Object.keys(m).length > (big ? Object.keys(big).length : 0)) big = m;
      if (!big) return null;
      delete big[Object.keys(big)[0]];
      for (const l of Object.keys(fixes)) {
        if (!isObj(fixes[l])) continue;
        for (const k of Object.keys(fixes[l])) if (isObj(fixes[l][k]) && !Object.keys(fixes[l][k]).length) delete fixes[l][k];
        if (!Object.keys(fixes[l]).length) delete fixes[l];
      }
    }
    return s;
  }

  /** Change settings. When they can't be saved, the page goes back to showing the stored ones.
   *  A write replaces all of them, so the worker does it for every page and video tab, one at a
   *  time (it has SL.wordsSerial, and must not message itself; there it may also be a function of the
   *  settings as they are when it is written). Each change is sent at once, never after the answer
   *  to the one before: a popup can close right after the click. */
  let setChain = Promise.resolve(); // everything asked for so far
  let asked = 0;
  const askedLast = {}; // setting -> number of the last change to it here
  function setSettings(patch) {
    const n = ++asked;
    if (!SL.wordsSerial) for (const k of Object.keys(patch)) askedLast[k] = n;
    const p = SL.wordsSerial ? writeSettings(patch) : writeInWorker(patch, n);
    setChain = Promise.all([setChain, p.catch(() => {})]);
    p.catch(showStored);
    return p;
  }
  const ANSWER_MS = 15000;
  // A stopped worker never gets the message of a page that closes right after it. So the change is
  // also left as a note in storage.local: that wakes the worker (background.js), which saves each
  // change once (savePageSettings) and takes its note away.
  const NOTE = 'settingsWaiting:'; // + page:number
  const pageId = Math.random().toString(36).slice(2, 12);
  const isNote = (k) => typeof k === 'string' && k.startsWith(NOTE);
  async function writeInWorker(patch, n) {
    let t = 0;
    const note = NOTE + pageId + ':' + n;
    let left = null;
    try {
      left = Promise.resolve(api.storage.local.set({ [note]: { patch, at: Date.now() } })).catch(() => {});
    } catch {}
    try {
      const late = new Promise((_, fail) => (t = setTimeout(() => fail(new Error('No answer')), ANSWER_MS)));
      const next = await Promise.race([send('settings.set', { patch, note }), late]);
      if (isObj(next)) return Object.assign({}, DEFAULTS, next);
    } catch (e) {
      if (e.answered && /quota/i.test(errText(e))) throw e; // (it tried all there is to try)
    } finally {
      clearTimeout(t);
    }
    // No worker that knows the message (an app's older one, or none): written here,
    // without what was changed again since.
    if (left) left.then(() => api.storage.local.remove(note)).catch(() => {});
    return writeSettings(Object.fromEntries(Object.entries(patch).filter(([k]) => askedLast[k] === n)));
  }

  const saved = new Map(); // note -> its answer
  const lastSaved = new Map(); // page:setting -> number of the last change saved
  /** In the worker: a page's change, as its message or its note brings it. Whichever comes first
   *  saves it; one that comes after a later change of the same setting on that page leaves it. */
  function savePageSettings(patch, note) {
    // Only settings Subling knows: a web page's process may ask for this. (null takes out one
    // that a newer version left: resetSettings.)
    const known = isObj(patch) ? Object.entries(patch).filter(([k, v]) => hasOwn(DEFAULTS, k) || (v === null && k !== '__proto__')) : [];
    if (!isNote(note)) return writeSettings(Object.fromEntries(known));
    let p = saved.get(note);
    if (!p) {
      const [page, n] = note.slice(NOTE.length).split(':');
      const now = known.filter(([k]) => !(lastSaved.get(page + ':' + k) > +n));
      for (const [k] of now) lastSaved.set(page + ':' + k, +n);
      p = writeSettings(Object.fromEntries(now));
      saved.set(note, p);
      if (saved.size > 500) saved.delete(saved.keys().next().value);
    }
    const done = () => Promise.resolve(api.storage.local && api.storage.local.remove(note)).catch(() => {});
    p.then(done, done);
    return p;
  }
  /** The notes among { key: note }, in the order they were left. */
  function savePageNotes(all) {
    const notes = Object.entries(all).filter(([k, v]) => isNote(k) && isObj(v));
    notes.sort((a, b) => a[1].at - b[1].at || a[0].split(':')[2] - b[0].split(':')[2]);
    return Promise.all(notes.map(([k, v]) => savePageSettings(v.patch, k).catch(() => {})));
  }

  /** A saved pair list made safe: two language codes each, no repeats, at most 50 (Pier's pairsOf). */
  function langPairs(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    const code = (c) => typeof c === 'string' && /^[A-Za-z-]{2,12}$/.test(c);
    for (const p of list.slice(0, 50)) {
      if (!p || !code(p.target) || !code(p.native)) continue;
      if (!out.some((o) => o.target === p.target && o.native === p.native)) out.push({ target: p.target, native: p.native });
    }
    return out;
  }

  /** When each saved pair was saved or removed: { 'es>en': [1 saved | 0 removed, ms] }. Every pair
   *  in the list is in it (0 ms: saved before times were kept); of the removed ones the newest stay,
   *  60 entries in all, because all settings share one 8 KB item in storage.sync. */
  const pairKey = (p) => p.target + '>' + p.native;
  function langPairLog(log, list) {
    const times = {};
    for (const [k, e] of Object.entries(log && typeof log === 'object' && !Array.isArray(log) ? log : {})) {
      if (!/^[A-Za-z-]{2,12}>[A-Za-z-]{2,12}$/.test(k) || !Array.isArray(e)) continue;
      times[k] = [e[0] ? 1 : 0, Number.isFinite(e[1]) && e[1] > 0 ? e[1] : 0];
    }
    const out = {};
    for (const p of langPairs(list)) out[pairKey(p)] = [1, (times[pairKey(p)] || [0, 0])[1]];
    const gone = Object.entries(times).filter(([k, e]) => !e[0] && !out[k]).sort((a, b) => b[1][1] - a[1][1] || (a[0] < b[0] ? -1 : 1));
    for (const [k, e] of gone.slice(0, Math.max(0, 60 - Object.keys(out).length))) out[k] = e;
    return out;
  }

  /** The later of two on-or-off choices kept as their time (see syncWatching); off when they tie. */
  SL.laterChoice = (a, b) => {
    const ok = (v) => (typeof v === 'number' && Math.abs(v) <= 2 ** 52 ? v : 0);
    const [x, y] = [ok(a), ok(b)];
    return Math.abs(x) === Math.abs(y) ? Math.min(x, y) : Math.abs(x) > Math.abs(y) ? x : y;
  };

  /** Do the last videos go along with sync? Yes, unless the person turned that off (here or elsewhere). */
  SL.watchingOn = (...choices) => choices.every((v) => v !== false) && choices.reduce(SL.laterChoice, 0) >= 0;
  /** What that switch says, wherever it is shown. */
  SL.WATCHING_NOTE = 'On unless you turn it off. While you are signed in, the last 50 videos you used Subling on, from YouTube, Netflix and other known video sites, finished ones too, go to your secret gist: title, channel, link, length, your place and how much of it you know. Anyone with the gist’s link could read them. Off removes the list from the gist. GitHub may keep older versions of it.';

  /** The settings with a change made to them (pure). */
  function patched(cur, patch) {
    const next = Object.assign({}, cur, patch);
    // A new learning or native language keeps its pair, and the one before it, in the saved pairs.
    if (('targetLang' in patch || 'nativeLang' in patch) && !('langPresets' in patch)) {
      const pairs = langPairs(cur.langPresets);
      const add = (target, native) => {
        if (target && native && !pairs.some((p) => p.target === target && p.native === native)) pairs.push({ target, native });
      };
      if (next.targetLang !== cur.targetLang || next.nativeLang !== cur.nativeLang) {
        if (!pairs.length) add(cur.targetLang, cur.nativeLang);
        add(next.targetLang, next.nativeLang);
      }
      next.langPresets = langPairs(pairs);
    }
    // Pairs saved or removed here get their time (sync brings its own).
    if (!('langPairTimes' in patch) && JSON.stringify(next.langPresets) !== JSON.stringify(cur.langPresets)) {
      const was = langPairs(cur.langPresets).map(pairKey);
      const is = langPairs(next.langPresets).map(pairKey);
      const log = Object.assign({}, cur.langPairTimes);
      const now = Date.now();
      for (const k of is) if (!was.includes(k)) log[k] = [1, now];
      for (const k of was) if (!is.includes(k)) log[k] = [0, now];
      next.langPairTimes = langPairLog(log, next.langPresets);
    }
    // On or off, with its time: an off is kept, and no other device's older choice comes over it.
    // ("Reset settings" puts it at 0: no choice, so the one made before stays, an off above all.)
    if ('syncWatching' in patch) {
      const was = SL.laterChoice(cur.syncWatching, 0);
      const to = patch.syncWatching;
      const at = Math.max(Date.now(), Math.abs(was) + 1);
      next.syncWatching = to === true ? at : to === false ? -at : SL.laterChoice(was, to);
    }
    // Somebody new changes the language before the first video: the meanings go by its own level.
    if (next.targetLang !== cur.targetLang && !('wordGlosses' in patch) && SL.startMeanings) {
      const m = SL.startMeanings(cur, SL.findLevel(cur, cur.targetLang), SL.findLevel(next, next.targetLang));
      if (m) next.wordGlosses = m;
    }
    return next;
  }

  const shown = []; // onSettings' listeners
  async function showStored() {
    if (!shown.length) return;
    for (let c; c !== setChain; ) await (c = setChain); // (what is still being written comes with it)
    getSettings().then(
      (s) => {
        for (const cb of shown) {
          try {
            cb(Object.assign({}, s));
          } catch (e) {
            console.warn('[Subling] settings', e);
          }
        }
      },
      () => {}
    );
  }

  function onSettings(cb) {
    shown.push(cb);
    api.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.settings) {
        cb(Object.assign({}, DEFAULTS, changes.settings.newValue || {}));
      }
    });
  }

  // ---------- utilities ----------
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  }

  function normWord(w, lang) {
    let s = String(w || '').normalize('NFC');
    s = s.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
    try {
      s = s.toLocaleLowerCase(lang || undefined);
    } catch {
      s = s.toLowerCase();
    }
    return s;
  }

  /** Word families: a word with no status of its own takes its family's. fam: Map form → base form
   *  (bg dict.families); map: { word: status }; times: { word: ms } (a word with a time but no
   *  status was set back to New by hand, and stays New). A family is Learning or Known when its
   *  base form is, or when two or more of its forms are (one form alone says little: "como" is
   *  also "like", and knowing it is not knowing comer). Returns k → { status, base } or null. */
  // Word maps ({ word: status }, { word: time }) are keyed by words from subtitles, pages, backups
  // and the sync gist: "constructor", "toString" or "valueOf" are words too, so a lookup must only
  // see the map's own entries, never Object.prototype's.
  const hasOwn = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const own = (o, k) => (hasOwn(o, k) ? o[k] : undefined);
  /** A copy of a stored word map without a prototype, so map[word] and `word in map` are safe. */
  function wordMap(o) {
    const m = Object.create(null);
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) m[k] = o[k];
    return m;
  }

  function familyResolver(map, fam, times) {
    const counts = new Map(); // base -> [learning, known] forms
    for (const k of Object.keys(map || {})) {
      const s = map[k];
      if (s !== 1 && s !== 2) continue;
      const b = fam.get(k);
      if (!b) continue;
      let c = counts.get(b);
      if (!c) counts.set(b, (c = [0, 0]));
      c[s - 1]++;
    }
    const fs = new Map();
    for (const [b, c] of counts) {
      if (c[1] >= 2) fs.set(b, 2);
      else if (c[0] + c[1] >= 2) fs.set(b, 1);
    }
    return (k) => {
      if (!k || own(map, k) || hasOwn(times, k)) return null;
      const b = fam.get(k);
      if (b) {
        const s = own(map, b);
        if (s === 1 || s === 2) return { status: s, base: b };
        return !s && fs.has(b) ? { status: fs.get(b), base: b } : null;
      }
      return fs.has(k) ? { status: fs.get(k), base: k } : null;
    };
  }

  // The words that say “not”, per language (whole words; in scripts without spaces, any part).
  const NEGATES = {
    en: "no|not|never|none|nothing|nobody|nowhere|neither|nor|without|cannot|\\p{L}+n't",
    de: 'nicht|nichts|kein|keine|keinen|keinem|keiner|keines|keins|nie|niemals|niemand|niemanden|niemandem|nirgends|nirgendwo|ohne|weder|nein|null bock',
    es: 'no|nunca|jamás|nada|nadie|ningún|ninguno|ninguna|ni|tampoco|sin',
    fr: 'ne|n|non|pas|jamais|rien|aucun|aucune|personne|ni|sans|guère|peux plus',
    it: 'non|no|mai|niente|nulla|nessuno|nessuna|nessun|senza|né|neanche|nemmeno|neppure',
    pt: 'não|nunca|jamais|nada|ninguém|nenhum|nenhuma|nem|sem|tampouco',
    nl: 'niet|niets|geen|nooit|niemand|nergens|zonder|nee|noch',
    sv: 'inte|ej|icke|aldrig|ingen|inget|inga|ingenting|utan|nej',
    pl: 'nie|nigdy|nic|nikt|żaden|żadna|żadne|bez|ani',
    ru: 'не|нет|ни|никогда|ничего|никто|никого|нельзя|без',
    tr: 'değil|yok|hayır|asla|hiç|hiçbir',
    id: 'tidak|tak|bukan|jangan|belum|tanpa|nggak|gak',
    vi: 'không|chưa|chẳng|đừng|chả',
    ar: 'لا|لم|لن|ليس|ليست|ما|بدون|غير',
    hi: 'नहीं|न|मत|ना|बिना|कभी नहीं',
  };
  const NEGATES_IN = { ja: /な[いくかけし]|ません|ずに|ねえ|[不無未]/u, zh: /[不没沒無无未非勿]/u, ko: /(?:^| )안 |[못않없]|아니|말[고아]/u };
  const negatesRe = {};
  /** Does this text (an expression or a meaning) hold a negation? */
  function negates(text, lang) {
    const base = String(lang || '').split('-')[0];
    const s = String(text || '').toLowerCase().replace(/’/g, "'");
    if (NEGATES_IN[base]) return NEGATES_IN[base].test(s);
    if (!Object.hasOwn(NEGATES, base)) return false;
    const re = (negatesRe[base] = negatesRe[base] || new RegExp('(?<![\\p{L}\\p{M}])(?:' + NEGATES[base] + ')(?![\\p{L}\\p{M}])', 'u'));
    return re.test(s);
  }
  /** The word translation that fits this line: the usual one when the line's translation has it,
   *  else the first of the word's other meanings (alts, most common first) that it has ("cours":
   *  course → "class" in "For your first class."), else the usual one. */
  function pickGloss(gl, alts, line, tl) {
    if (!gl || !line || !Array.isArray(alts) || !alts.length) return gl;
    const fits = glossFits(line);
    if (fits(gl)) return gl;
    // (never one that loses the “not”: “never” is not “ever” because the line says “don't ever”)
    const no = negates(gl, tl || 'en');
    const a = alts.find((x) => x && fits(x) && (!no || negates(x, tl || 'en')));
    return a || gl;
  }
  /** A word written the same in both languages ("Bank") has nothing to say under it, unless the
   *  line's translation has another of its meanings ("We sit on the bench") and not the word: then
   *  that one. word: as written; '' = nothing to show. */
  function pickSame(word, alts, line, tl) {
    const g = pickGloss(word, alts, line, tl);
    return String(g).toLocaleLowerCase() === String(word).toLocaleLowerCase() ? '' : g;
  }
  /** (line) → (term) → whether the line's translation has the term (or it with another ending). */
  function glossFits(line) {
    const L = ' ' + String(line || '').toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ') + ' ';
    const words = L.trim().split(' ');
    return (t0) => {
      const t = String(t0 || '')
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ')
        .trim()
        .replace(/^(to|the|a|an) /, '');
      if (!t) return false;
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(t)) return L.includes(t);
      if (L.includes(' ' + t + ' ')) return true;
      if (t.includes(' ') || t.length < 4) return false;
      // the same word with another ending: class / classes, eat / eating, tired / tiredness
      return words.some((w) => (w.startsWith(t) && w.length - t.length <= 3) || (w.length >= 4 && t.startsWith(w) && t.length - w.length <= 2));
    };
  }

  function fmtTime(sec) {
    if (!isFinite(sec)) return '0:00';
    sec = Math.max(0, sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const mm = h ? String(m).padStart(2, '0') : String(m);
    return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  function hash(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // What someone changes by hand on a page they may close in the same moment. Like a setting it is
  // also left as a note (background.js runChange does each once): a stopped worker never gets the
  // message of a page that is gone.
  const KEPT = new Set(['meanings.set', 'words.set', 'words.restore', 'cards.grade', 'cards.update', 'cards.remove', 'bookmarks.add', 'bookmarks.remove']);
  // What a playing video reports by itself. That goes by message alone, so watching writes nothing
  // extra: only what has no answer yet when the page closes is left as a note.
  const REPORTED = new Set(['activity.add', 'recent.update', 'history.add']);
  const unanswered = new Map(); // note -> what it would say
  let closing = false;
  const CHANGE = 'changeWaiting:'; // + page:number
  let changes = 0;
  function putNote(note, v) {
    try {
      Promise.resolve(api.storage.local.set({ [note]: v })).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }
  /** Leaves the note and returns its name, or '' for what is only asked. */
  function leaveNote(type, data) {
    const reported = REPORTED.has(type);
    if (!(reported || KEPT.has(type)) || SL.wordsSerial) return '';
    const note = CHANGE + pageId + ':' + ++changes;
    const v = { type, data, at: Date.now() };
    if (!reported) return putNote(note, v) ? note : '';
    if (closing) putNote(note, v);
    else unanswered.set(note, v);
    return note;
  }
  if (g.document && g.addEventListener) {
    g.addEventListener('pagehide', () => {
      closing = true;
      for (const [note, v] of unanswered) putNote(note, v);
      unanswered.clear();
    });
    g.addEventListener('pageshow', () => (closing = false)); // (back from the browser's page cache)
  }

  async function send(type, data) {
    const note = leaveNote(type, data);
    // unwritten: a name without a note, so there is none to take away.
    const name = note ? (unanswered.has(note) ? { note, unwritten: true } : { note }) : {};
    try {
      const res = await api.runtime.sendMessage(Object.assign({ type }, data || {}, name));
      if (!res) throw new Error('No response from Subling background');
      // (answered: the worker got it and said no, not a worker that is missing or older)
      if (!res.ok) throw Object.assign(new Error(res.error || 'Request failed'), { answered: true });
      return res.data;
    } catch (e) {
      // (the page says it failed, and it may be done again: then not a second time from the note)
      // (a report isn't made again: its note stays)
      if (note && !e.answered && KEPT.has(type)) Promise.resolve(api.storage.local.remove(note)).catch(() => {});
      const msg = String((e && e.message) || e);
      if (/context invalidated|Receiving end does not exist/i.test(msg)) {
        throw new Error('Subling was updated. Reload this page.');
      }
      throw e;
    } finally {
      unanswered.delete(note);
    }
  }

  /** Subtitles made by themselves (content/main.js), and how far a live stream is held back for them.
   *  On unless turned off. Only what differs from the defaults is stored, and a browser may share it between
   *  computers with different versions: so “on” and “off” are values of their own ('on', 'off', -1), which
   *  none of them takes for the default. */
  const has = (list, x) => Array.isArray(list) && list.includes(x);
  const without = (list, x) => (Array.isArray(list) ? list.filter((y) => y !== x) : []);
  SL.liveSubs = {
    DELAY: 5,
    // (Not on an iPhone: there it uses data, and may download Apple's files. The app has a switch of
    // its own, for Twitch: settings.madeSites.)
    on: (S) => S.madeLive !== 'off' && (g.__SL_CTX || {}).platform !== 'ios',
    /** Do they start by themselves on this host, for this channel ('twitch:name')? */
    starts(S, host, live, channel) {
      if (live && channel && has(S.madeNot, channel)) return false;
      return has(S.madeSites, host) || (!!live && this.on(S) && !has(S.madeNot, host));
    },
    /** One channel left out, or not any more: the settings to change. */
    channel: (S, channel, on) => ({ madeNot: on ? without(S.madeNot, channel) : without(S.madeNot, channel).concat(channel) }),
    /** “Always” switched for a host: the settings to change. */
    always(S, host, live, on) {
      const madeSites = without(S.madeSites, host);
      const madeNot = without(S.madeNot, host);
      if (!on && live && this.on(S)) madeNot.push(host);
      if (on && !(live && this.on(S))) madeSites.push(host);
      return { madeSites, madeNot };
    },
    /** Seconds a live stream is held back; 0: not. */
    delay(S) {
      const n = +S.madeDelay || 0;
      return n > 0 ? n : n === 0 && this.on(S) ? this.DELAY : 0;
    },
  };

  SL.DEFAULTS = DEFAULTS;
  SL.WORD_LEVELS = WORD_LEVELS;
  SL.levelWords = levelWords;
  SL.ANKI_SOURCES = ANKI_SOURCES;
  SL.PLAY_MODES = PLAY_MODES;
  SL.SOURCE_LABELS = SOURCE_LABELS;
  SL.deckFor = deckFor;
  /** How hard a video's subtitles are, from the share of their words already known: [id, name]. */
  SL.levelOf = (pct) => (pct >= 95 ? ['easy', 'Easy'] : pct >= 85 ? ['ok', 'Comfortable'] : pct >= 70 ? ['mid', 'Challenging'] : ['hard', 'Hard']);
  SL.videoKey = videoKey;
  /** The level picked for a language (0: just starting), undefined when none was: someone who never
   *  picked one is not sent to videos for beginners. */
  SL.findLevel = (S, lang) => {
    const l = own((S && S.knownLevel) || {}, SL.normLang(lang));
    return Number.isFinite(l) ? l : undefined;
  };
  /** The meanings under new words when somebody new goes from one level to another (undefined: none
   *  picked), or nothing to leave them: the two lowest levels start with them, any other takes them
   *  away again; a choice made elsewhere is never replaced. New: a fresh install (cardsFromLearning is
   *  on only there, and settings that come by sync turn it off) before its first video. */
  SL.startMeanings = (S, was, level) => {
    if (S.onboarded || S.cardsFromLearning !== true) return;
    const low = (l) => l !== undefined && l < 2;
    if (low(level) && !low(was) && S.wordGlosses === 'none') return 'unknown';
    if (!low(level) && low(was) && S.wordGlosses === 'unknown') return 'none';
  };
  /** A level picked on the welcome page: { knownLevel }, with the meanings that go with it. */
  SL.welcomeLevel = (S, lang, level) => {
    const out = { knownLevel: Object.assign({}, S.knownLevel, { [SL.normLang(lang)]: level }) };
    const m = SL.startMeanings(S, SL.findLevel(S, lang), level);
    if (m) out.wordGlosses = m;
    return out;
  };
  /** A YouTube search in a language that suits a level, only videos with subtitles (sp=EgIoAQ%3D%3D). */
  SL.findVideosUrl = (lang, level) => `https://www.youtube.com/results?search_query=${encodeURIComponent(SL.findWords(lang, level))}&sp=EgIoAQ%3D%3D`;

  /** What to tell someone after anki.add ({ text, kind: 'ok'|'warn'|'error' }). res as bg returns it. */
  SL.cardSavedText = function (res, deck) {
    const r = res || {};
    const d = r.deck || deck || 'Anki';
    if (r.noteId) return { text: `Saved to Cards and to “${d}” in Anki`, kind: 'ok' };
    if (r.queued) return { text: `Saved to Cards. It goes to “${d}” when Anki is open.`, kind: 'ok' };
    if (r.error && r.saved && r.queueFull) return { text: `Saved to Cards. ${r.error}`, kind: 'warn' };
    if (r.error && r.saved) return { text: `Saved to Cards. Anki said: ${r.error}`, kind: 'warn' };
    if (r.saved) return { text: 'Saved to Cards', kind: 'ok' };
    return { text: r.error || 'The card was not saved.', kind: 'error' };
  };
  /** Settings that hold a key, token or password of the person's own (a translator's API key,
   *  AnkiConnect's key): never written to a backup file, never taken from one. */
  const isSecretSetting = (k) => k === 'deeplKey' || k === 'libreKey' || k === 'ankiKey' || /(apikey|token|secret|password)$/i.test(k);
  SL.isSecretSetting = isSecretSetting;
  /** A copy of settings without those (a backup file's settings, written or restored). */
  SL.settingsWithoutSecrets = (s) => {
    const out = {};
    // (nor the pairs' times: a pair a backup brings back is saved now, not when it was then; nor
    // whether your videos go to your gist: only the switch turns that on)
    for (const [k, v] of Object.entries(s || {})) if (!isSecretSetting(k) && k !== 'langPairTimes' && k !== 'syncWatching') out[k] = v;
    return out;
  };
  /** A backup's settings, for restoring: without those, and without what this version doesn't
   *  know or what isn't of the setting's type (one bad value stops the pages that read it). */
  const NULL_OR = {
    ankiAudioPadStart: Number.isFinite,
    ankiAudioPadEnd: Number.isFinite,
    ankiFieldMap: (v) => isObj(v) && Object.values(v).every((x) => typeof x === 'string'),
  };
  const MAPS = {
    ankiDeckByLang: (m) => only(m, (v) => typeof v === 'string'),
    knownLevel: (m) => only(m, Number.isFinite),
    madeFixes: (m) => {
      const out = {};
      for (const [l, by] of Object.entries(only(m, isObj))) {
        out[l] = {};
        for (const [c, fixes] of Object.entries(only(by, isObj))) out[l][c] = only(fixes, (v) => typeof v === 'string');
      }
      return out;
    },
  };
  SL.restorableSettings = (settings) => {
    const out = {};
    // (a backup from before there were cards from Learning is someone's who used Subling already: off)
    if (isObj(settings)) out.cardsFromLearning = out.firstVideo = false;
    for (const [k, v] of Object.entries(SL.settingsWithoutSecrets(settings))) {
      if (!hasOwn(DEFAULTS, k)) continue;
      const d = DEFAULTS[k];
      if (d === null) {
        if (v === null || (NULL_OR[k] && NULL_OR[k](v))) out[k] = v;
      } else if (Array.isArray(d)) {
        if (Array.isArray(v)) out[k] = k === 'langPresets' ? langPairs(v) : v.filter(isText);
      } else if (isObj(d)) {
        if (!isObj(v)) continue;
        if (MAPS[k]) out[k] = MAPS[k](v);
        // (customMode: its known parts, the default for one that is damaged)
        else out[k] = Object.assign({}, d, only(v, (x, p) => hasOwn(d, p) && typeof x === typeof d[p]));
      } else if (typeof v === typeof d && (typeof v !== 'number' || isFinite(v))) out[k] = v;
    }
    return out;
  };
  /** What "Reset settings" keeps: your keys and addresses (translator, AnkiConnect), your languages
   *  and level, and that the welcome was seen. Everything else goes back to its default. */
  const KEPT_ON_RESET = ['targetLang', 'nativeLang', 'langPresets', 'langPairTimes', 'knownLevel', 'libreUrl', 'ankiUrl', 'onboarded'];
  SL.settingsAfterReset = (s) => {
    const out = { onboarded: true };
    for (const [k, v] of Object.entries(s || {})) if (isSecretSetting(k) || KEPT_ON_RESET.includes(k)) out[k] = v;
    out.onboarded = true;
    return out;
  };
  /** "Reset settings", as a change like any other: all but those back to the default. */
  SL.resetSettings = async () => {
    const cur = await getSettings();
    const kept = SL.settingsAfterReset(cur);
    const patch = { onboarded: true };
    for (const k of Object.keys(cur)) if (!hasOwn(kept, k)) patch[k] = hasOwn(DEFAULTS, k) ? DEFAULTS[k] : null;
    return setSettings(patch);
  };

  /**
   * The Home offer to keep your words safe (pure; tests use it): sync is off, 100 or more words
   * are marked, and there was no backup file and no offer in the last 30 days.
   * state: { words, syncOn, lastBackup, lastNudge } (times in ms); now in ms.
   */
  SL.backupNudgeDue = (state, now) => {
    const st = state || {};
    const MONTH = 30 * 86400000;
    now = now == null ? Date.now() : now;
    if (st.syncOn || !(Number(st.words) >= 100)) return false;
    return now - (Number(st.lastBackup) || 0) >= MONTH && now - (Number(st.lastNudge) || 0) >= MONTH;
  };

  /** Storage keys never in a backup file and never taken from one: the sync token and sync
   *  bookkeeping, word change times (wt:<lang>, re-stamped when words are written), the Anki queue,
   *  the text of streams (large, shared/transcripts.js), places on their way into the Reader's
   *  list, changes on their way to the worker, how far the setup pages got, and the update-check cache. */
  SL.notBackedUp = (k) =>
    k === 'ankiQueue' || k === 'welcome' || k === 'updateCheck' || k === 'countedNotes' || k === 'activityDevice' || k === 'backupAt' || k === 'backupNudgeAt' || k.startsWith('wt:') || k === 'transcripts' || k.startsWith('tr:') || k.startsWith('readerPlace:') || k.startsWith('settingsWaiting:') || k.startsWith('changeWaiting:') || k.startsWith('sync');

  /** What of storage.local goes into a backup file (pure). The device's id goes as `activityOf`, with
   *  its days: an older Subling keeps every key it doesn't know, and must not take the id as its own. */
  SL.backupOf = (all) => {
    const local = {};
    for (const [k, v] of Object.entries(all)) if (!SL.notBackedUp(k)) local[k] = v;
    if (all.activityDevice) local.activityOf = { id: all.activityDevice, days: all.activity || {} };
    return local;
  };

  /**
   * Restoring a backup (pure; the worker runs it): what to write to storage.local, given everything
   * there now, the backup's storage, when that was saved (`at`, 0 when unknown) and the time now.
   * Nothing newer here is lost: words here keep their status and words learned since stay; history,
   * recent videos and Reader texts are joined (the newer copy of each entry wins); the days'
   * counts go under the device they were made on; met-word counts keep the larger count; anything else already here
   * stays as it is, and only what is missing is filled in. Bookmarks join too, the newer per id;
   * the deck is merged by its owner (bg/cards.js, cards.restore). What is damaged is left out.
   * Words come with their change times (wt:), so on synced devices what was changed after the
   * backup wins: a word new here is as old as the backup. One set back to New here comes back as
   * changed now.
   */
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isText = (v) => typeof v === 'string' && !!v;
  /** The entries of a map that pass (none when it isn't a map). */
  const only = (map, ok) => {
    const out = {};
    if (isObj(map)) for (const [k, v] of Object.entries(map)) if (k && k !== '__proto__' && ok(v, k)) out[k] = v;
    return out;
  };
  /**
   * Daily counts of all devices (docs/SYNC.md, "Daily counts"): { [device id]: { day: [at, { lang: counts }] } }.
   * Each device changes only its own entries, so nothing is ever counted twice.
   */
  const OLD_BACKUP = 'backup'; // days from a backup that doesn't say which device it is of
  const CUEDECK = 'cuedeck'; // reviews answered in CueDeck, whichever device took them over
  const DAYS_KEPT = 400; // days with counts, per device: by number, so a wrong clock can't age the others away
  const DAY_RE = /^\d{4}-\d\d-\d\d$/;
  const sorted = (v) => (isObj(v) ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + sorted(v[k])).join(',') + '}' : JSON.stringify(v));
  const cleanDay = (byLang) => {
    const out = {};
    for (const [l, c] of Object.entries(only(byLang, (v, k) => isObj(v) && /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(k)))) {
      const row = only(c, (n, k) => /^[a-z]{1,20}$/i.test(k) && typeof n === 'number' && isFinite(n) && n > 0);
      if (Object.keys(row).length) out[l] = row;
    }
    return out;
  };
  const maxDay = (a, b) => {
    const out = JSON.parse(JSON.stringify(a));
    for (const [l, c] of Object.entries(b)) {
      const row = own(out, l) || (out[l] = {});
      for (const [k, n] of Object.entries(c)) if (n > (own(row, k) || 0)) row[k] = n;
    }
    return out;
  };
  const deviceDays = (SL.deviceDays = {
    OLD_BACKUP,
    CUEDECK,
    /** Drops all but the newest DAYS_KEPT days of a map by day (changed in place). */
    trim(days) {
      const list = Object.keys(days).sort();
      for (const d of list.slice(0, Math.max(0, list.length - DAYS_KEPT))) delete days[d];
      return days;
    },
    newId: () => {
      const b = new Uint8Array(8);
      if (g.crypto && g.crypto.getRandomValues) g.crypto.getRandomValues(b);
      else b.forEach((_, i) => (b[i] = Math.random() * 256));
      return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    },
    isId: (id) => typeof id === 'string' && /^[a-z0-9]{4,40}$/.test(id),
    /** One device's entries from its stored counts and the times they changed. */
    entries(activity, times) {
      const out = {};
      for (const [day, byLang] of Object.entries(only(activity, (v, d) => isObj(v) && DAY_RE.test(d)))) out[day] = [Number(own(times || {}, day)) || 1, cleanDay(byLang)];
      return out;
    },
    /** Only what has the right shape. */
    clean(devices) {
      const out = {};
      for (const [id, days] of Object.entries(only(devices, (v, k) => isObj(v) && deviceDays.isId(k)))) {
        const d = only(days, (e, day) => DAY_RE.test(day) && Array.isArray(e) && Number.isFinite(e[0]) && isObj(e[1]));
        for (const k of Object.keys(d)) d[k] = [d[k][0], cleanDay(d[k][1])];
        if (Object.keys(d).length) out[id] = d;
      }
      return out;
    },
    /** Joins clean lists: per device and day the later entry; the same whatever the order. */
    join(...lists) {
      const out = {};
      for (const list of lists) {
        for (const [id, days] of Object.entries(list)) {
          const to = out[id] || (out[id] = {});
          for (const [day, e] of Object.entries(days)) {
            const had = to[day];
            if (!had) to[day] = e;
            else if (id === OLD_BACKUP || id === CUEDECK) to[day] = [1, maxDay(had[1], e[1])];
            else if (e[0] > had[0] || (e[0] === had[0] && sorted(e[1]) > sorted(had[1]))) to[day] = e;
          }
        }
      }
      return out;
    },
    /** Storage writes that give this device its id. After a restore by a Subling that knew no ids
     *  (2.82.0), its counts hold the other device's days: those go under that one's id (the larger
     *  of the two was kept, so what is over is what was counted here). */
    adopt(cur) {
      const out = { activityDevice: deviceDays.newId() };
      const of = cur.activityOf;
      if (!isObj(of)) return out;
      out.activityOf = null;
      if (!deviceDays.isId(of.id)) return out;
      const theirs = deviceDays.entries(of.days, cur.activityAt);
      const days = JSON.parse(JSON.stringify(isObj(cur.activity) ? cur.activity : {}));
      for (const [day, e] of Object.entries(theirs)) {
        for (const [l, c] of Object.entries(e[1])) {
          const row = own(own(days, day) || {}, l);
          if (row) for (const [k, n] of Object.entries(c)) row[k] = Math.max(0, Math.round(((Number(row[k]) || 0) - n) * 10) / 10);
        }
        if (days[day] && !Object.keys(cleanDay(days[day])).length) delete days[day];
      }
      out.activity = days;
      out.activityOthers = deviceDays.join(deviceDays.clean(cur.activityOthers), deviceDays.clean({ [of.id]: theirs }));
      return out;
    },
    same: (a, b) => !!a && !!b && a[0] === b[0] && sorted(a[1]) === sorted(b[1]),
    /** This device's counts and the others' together: { day: { lang: counts } }. */
    total(activity, others) {
      const all = {};
      const add = (days) => {
        for (const [day, e] of Object.entries(days)) {
          const d = all[day] || (all[day] = {});
          for (const [l, c] of Object.entries(e[1])) {
            const row = own(d, l) || (d[l] = {});
            for (const [k, n] of Object.entries(c)) row[k] = k === 'watch' ? Math.round(((own(row, k) || 0) + n) * 10) / 10 : (own(row, k) || 0) + n;
          }
        }
      };
      add(deviceDays.entries(activity));
      const list = deviceDays.clean(others);
      for (const [id, days] of Object.entries(list)) if (id !== OLD_BACKUP) add(days);
      for (const [day, e] of Object.entries(list[OLD_BACKUP] || {})) all[day] = maxDay(all[day] || {}, e[1]);
      return all;
    },
    /** Storage writes that put joined entries in place: this device's own back into `activity`. */
    split(devices, me, cur) {
      const out = {};
      const others = Object.assign({}, devices);
      if (me && others[me]) {
        const mine = deviceDays.entries(cur.activity, cur.activityAt);
        const newer = Object.entries(others[me]).filter(([day, e]) => !deviceDays.same(mine[day], e));
        if (newer.length) {
          out.activity = Object.assign({}, isObj(cur.activity) ? cur.activity : {});
          out.activityAt = Object.assign({}, isObj(cur.activityAt) ? cur.activityAt : {});
          for (const [day, e] of newer) {
            out.activity[day] = e[1];
            out.activityAt[day] = e[0];
          }
        }
        delete others[me];
      }
      if (sorted(others) !== sorted(cur.activityOthers || {})) out.activityOthers = others;
      return out;
    },
  });

  // ---------- meanings picked by hand (docs/SYNC.md, "Meanings") ----------
  // { 'es>en': { banco: ['bench', ms] } }: '' with a time is an undo. What can't be read is no choice.
  const MEANING_MAX = 80;
  const meaningText = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, MEANING_MAX).trim();
  function cleanMeaning(e) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'number' || !(e[1] > 0) || e[1] > 2 ** 52) return null;
    const t = meaningText(e[0]);
    return e[0] && !t ? null : [t, e[1]];
  }
  /** The newest thing a person did; on a tie a meaning over an undo, then the text that sorts last. */
  function pickMeaning(a, b) {
    if (!a || !b) return a || b;
    if (a[1] !== b[1]) return a[1] > b[1] ? a : b;
    return a[0] >= b[0] ? a : b;
  }
  /** Two of those maps, joined. */
  function mergeMeanings(a, b) {
    const out = {};
    for (const src of [a, b]) {
      if (!isObj(src)) continue;
      for (const [pair, m] of Object.entries(src)) {
        if (!isObj(m) || pair === '__proto__') continue;
        const o = own(out, pair) || {};
        for (const [w, e] of Object.entries(m)) {
          const x = w && w !== '__proto__' ? pickMeaning(own(o, w), cleanMeaning(e)) : null;
          if (x) o[w] = x;
        }
        if (Object.keys(o).length) out[pair] = o;
      }
    }
    return out;
  }
  const meaningPair = (lang, native) => SL.normLang(lang) + '>' + SL.normLang(native);
  /** The stored entry for a word, or null. */
  const meaningOf = (all, lang, native, word) => (word ? cleanMeaning(own(own(all, meaningPair(lang, native)), normWord(word, lang))) : null);
  /** For pages that show one word: the meaning picked for it, or ''. */
  const readMeaning = async (lang, native, word) => (meaningOf((await api.storage.local.get('meanings')).meanings, lang, native, word) || [''])[0];
  SL.meanings = { read: readMeaning, merge: mergeMeanings, of: meaningOf, pair: meaningPair, text: meaningText, MAX: MEANING_MAX };

  SL.mergeRestore = (cur, backup, at, now) => {
    cur = cur || {};
    const then = at > 0 ? Math.min(at, now) : 1;
    const out = {};
    const byNewest = (a, b) => (Number(b && b.at) || 0) - (Number(a && a.at) || 0);
    const joinList = (old, now, ok, idOf, max) => {
      const m = new Map();
      for (const e of [].concat(Array.isArray(old) ? old.filter((x) => x && ok(x)) : [], Array.isArray(now) ? now : [])) {
        if (!e || typeof e !== 'object') continue;
        const id = idOf(e);
        const had = m.get(id);
        if (!had || (Number(e.at) || 0) > (Number(had.at) || 0)) m.set(id, e);
      }
      return [...m.values()].sort(byNewest).slice(0, max);
    };
    for (const [k, v] of Object.entries(backup || {})) {
      if (SL.notBackedUp(k) || k === 'deck' || k === '__proto__' || v == null) continue;
      const here = own(cur, k);
      if (/^w:/.test(k)) {
        const tkey = 'wt:' + k.slice(2);
        const words = Object.assign({}, isObj(here) ? here : {});
        const times = Object.assign({}, isObj(own(cur, tkey)) ? cur[tkey] : {});
        const back = Object.entries(only(v, (st, w) => (st === 1 || st === 2 || st === 3) && !own(words, w)));
        for (const [w, st] of back) {
          words[w] = st;
          const t = Number(own(times, w)) || 0;
          times[w] = t > 0 ? Math.max(now, t + 1) : then;
        }
        if (back.length) Object.assign(out, { [k]: words, [tkey]: times });
      } else if (k === 'history') {
        out[k] = joinList(v, here, (e) => isText(e.word), (e) => (e.lang || '') + '\u0000' + String(e.word || '').toLowerCase(), 500);
      } else if (k === 'recent') {
        out[k] = joinList(v, here, (e) => isText(e.key) || isText(e.url), (e) => e.key || e.url, 50);
      } else if (k === 'recentWords') {
        out[k] = Object.assign(only(v, isObj), isObj(here) ? here : {});
      } else if (k === 'readerTexts') {
        out[k] = joinList(v, here, (e) => isText(e.id) && isText(e.text), (e) => e.id, 30);
      } else if (k === 'bookmarks') {
        const old = only(v, (b, id) => isObj(b) && b.id === id && (!!b.deleted || /^https?:\/\//i.test(b.url)));
        const all = Object.assign({}, isObj(here) ? here : {});
        for (const [id, b] of Object.entries(old)) if (!own(all, id) || (Number(b.ts) || 0) > (Number(all[id].ts) || 0)) all[id] = b;
        if (Object.keys(old).length) out[k] = all;
      } else if (k === 'meanings') {
        const all = mergeMeanings(here, v);
        if (Object.keys(all).length) out[k] = all;
      } else if (/^activity(At|Device|Others|Of)?$/.test(k)) {
        continue; // together, below
      } else if (/^seen:/.test(k)) {
        const old = only(v, (e) => Array.isArray(e) && Number.isFinite(e[0]));
        const m = Object.assign({}, isObj(here) ? here : {});
        for (const [w, e] of Object.entries(old)) if (!Array.isArray(own(m, w)) || e[0] > (m[w][0] | 0)) m[w] = e;
        out[k] = m;
      } else if (k === 'langsUsed') {
        out[k] = Object.assign(only(v, Number.isFinite), isObj(here) ? here : {});
      } else if (here === undefined && (k !== 'chromePacks' || Array.isArray(v))) {
        out[k] = v;
      }
    }
    if (backup && (backup.activity || backup.activityOthers)) {
      // Under the device the backup is of, so days that also come by sync count once.
      const D = deviceDays;
      const me = own(cur, 'activityDevice');
      const of = (own(backup, 'activityOf') || {}).id;
      const from = D.isId(of) ? of : D.OLD_BACKUP;
      const mine = me ? { [me]: D.entries(cur.activity, cur.activityAt) } : {};
      const days = D.clean({ [from]: D.entries(backup.activity, backup.activityAt) });
      Object.assign(out, D.split(D.join(D.clean(cur.activityOthers), mine, D.clean(backup.activityOthers), days), me, cur));
    }
    return out;
  };
  /** Restore a backup's storage in the worker, in line with the words marked meanwhile; where no
   *  worker knows the message (an app's older one), here. */
  SL.restoreLocal = async (local, at) => {
    try {
      await send('backup.restore', { local, at });
    } catch (e) {
      if (e.answered) throw e;
      await api.storage.local.set(SL.mergeRestore(await api.storage.local.get(null), local, at, Date.now()));
    }
  };
  SL.getSettings = getSettings;
  SL.migrateSettings = migrate;
  SL.migrateStored = migrateStored;
  SL.SETTINGS_VERSION = SETTINGS_VERSION;
  SL.setSettings = setSettings;
  /** The setup pages (welcome/): in Chrome and Firefox. '' in the apps and Safari, which have their own. */
  SL.welcomePage = () => (api && api.runtime && api.runtime.getURL && /^(chrome|moz)-extension:/.test(api.runtime.getURL('')) ? 'welcome/welcome.html' : '');
  SL.untouched = (s) => JSON.stringify(s) === JSON.stringify(DEFAULTS); // nothing was ever set
  SL.writeSettings = writeSettings;
  SL.savePageSettings = savePageSettings;
  SL.savePageNotes = savePageNotes;
  SL.isSettingsNote = isNote;
  SL.langPairs = langPairs;
  SL.langPairLog = langPairLog;
  SL.onSettings = onSettings;
  SL.esc = esc;
  SL.normWord = normWord;
  SL.familyResolver = familyResolver;
  SL.own = own;
  SL.hasOwn = hasOwn;
  SL.wordMap = wordMap;
  SL.pickGloss = pickGloss;
  SL.negates = negates;
  SL.pickSame = pickSame;
  SL.glossFits = glossFits;
  SL.fmtTime = fmtTime;
  SL.hash = hash;
  SL.sleep = sleep;
  /** Local calendar day as YYYY-MM-DD (the same days as the activity on the home base). */
  SL.dayKey = (t) => {
    const d = t instanceof Date ? t : new Date(t == null ? Date.now() : t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  SL.send = send;
  SL.keptChange = (type) => KEPT.has(type) || REPORTED.has(type);
  SL.isChangeNote = (k) => typeof k === 'string' && k.startsWith(CHANGE);
  /** Goes into the same write as the change itself, so a worker stopped right after it knows.
   *  owed: what is still to be added to the day's counts for it (bg/home.js addOwed). */
  SL.noteDone = (note, owed) => (note ? { [note]: owed ? { done: true, owed } : { done: true } } : {});
  SL.api = api;

  // ---------- theme for the extension's own pages (popup, settings, bookmarks) ----------
  // Pages opt in with <html data-sl-page> and load this file in <head>: the last theme is applied
  // from localStorage before the first paint, then kept in step with settings.theme.
  // Accent colours (settings.accent). Green, amber and blue-ish stay free for the word statuses.
  const ACCENTS = { blue: '#0a84ff', teal: '#0e8fa3', orange: '#e8590c', red: '#e5383b', graphite: '#636366' };
  SL.ACCENTS = ACCENTS;
  SL.accentColor = (name) => ACCENTS[name] || ACCENTS.blue;
  function applyPageAccent(name) {
    const d = g.document && g.document.documentElement;
    if (!d) return;
    const c = SL.accentColor(name);
    if (c === ACCENTS.blue) {
      d.style.removeProperty('--accent');
      d.style.removeProperty('--accent-soft');
    } else {
      d.style.setProperty('--accent', c);
      d.style.setProperty('--accent-soft', `color-mix(in srgb, ${c} 16%, transparent)`);
    }
    d.style.setProperty('--sl-accent', c);
    try {
      g.localStorage.setItem('sl-accent', name || 'blue');
    } catch {}
  }
  SL.applyPageAccent = applyPageAccent;
  function applyPageTheme(theme) {
    const d = g.document && g.document.documentElement;
    if (!d) return;
    if (theme === 'light' || theme === 'dark') d.setAttribute('data-theme', theme);
    else d.removeAttribute('data-theme');
    try {
      g.localStorage.setItem('sl-theme', theme || 'auto');
    } catch {}
  }
  SL.applyPageTheme = applyPageTheme;
  try {
    if (g.document && g.document.documentElement && g.document.documentElement.hasAttribute('data-sl-page')) {
      try {
        applyPageTheme(g.localStorage.getItem('sl-theme') || 'auto');
        applyPageAccent(g.localStorage.getItem('sl-accent') || 'blue');
      } catch {}
      getSettings().then((s) => (applyPageTheme(s.theme), applyPageAccent(s.accent)), () => {});
      onSettings((s) => (applyPageTheme(s.theme), applyPageAccent(s.accent)));
    }
  } catch {}
})(typeof globalThis !== 'undefined' ? globalThis : self);
