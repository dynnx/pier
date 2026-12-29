/* Subling — language table shared by every part of the extension.
 * code: Google Translate code (also used for TTS and Intl.Segmenter)
 * t3:   ISO 639-3 code used by Tatoeba for example sentences
 */
(function (g) {
  const SL = (g.SL = g.SL || {});

  // [code, English name, native name, tatoeba code]
  const RAW = [
    ['af', 'Afrikaans', 'Afrikaans', 'afr'],
    ['sq', 'Albanian', 'Shqip', 'sqi'],
    ['am', 'Amharic', 'አማርኛ', 'amh'],
    ['ar', 'Arabic', 'العربية', 'ara'],
    ['hy', 'Armenian', 'Հայերեն', 'hye'],
    ['as', 'Assamese', 'অসমীয়া', 'asm'],
    ['az', 'Azerbaijani', 'Azərbaycan', 'aze'],
    ['eu', 'Basque', 'Euskara', 'eus'],
    ['be', 'Belarusian', 'Беларуская', 'bel'],
    ['bn', 'Bengali', 'বাংলা', 'ben'],
    ['bs', 'Bosnian', 'Bosanski', 'bos'],
    ['bg', 'Bulgarian', 'Български', 'bul'],
    ['ca', 'Catalan', 'Català', 'cat'],
    ['ceb', 'Cebuano', 'Cebuano', 'ceb'],
    ['zh-CN', 'Chinese (Simplified)', '简体中文', 'cmn'],
    ['zh-TW', 'Chinese (Traditional)', '繁體中文', 'cmn'],
    ['yue', 'Cantonese', '粵語', 'yue'],
    ['co', 'Corsican', 'Corsu', 'cos'],
    ['hr', 'Croatian', 'Hrvatski', 'hrv'],
    ['cs', 'Czech', 'Čeština', 'ces'],
    ['da', 'Danish', 'Dansk', 'dan'],
    ['nl', 'Dutch', 'Nederlands', 'nld'],
    ['en', 'English', 'English', 'eng'],
    ['eo', 'Esperanto', 'Esperanto', 'epo'],
    ['et', 'Estonian', 'Eesti', 'est'],
    ['fil', 'Filipino', 'Filipino', 'tgl'],
    ['fi', 'Finnish', 'Suomi', 'fin'],
    ['fr', 'French', 'Français', 'fra'],
    ['fy', 'Frisian', 'Frysk', 'fry'],
    ['gl', 'Galician', 'Galego', 'glg'],
    ['ka', 'Georgian', 'ქართული', 'kat'],
    ['de', 'German', 'Deutsch', 'deu'],
    ['el', 'Greek', 'Ελληνικά', 'ell'],
    ['gu', 'Gujarati', 'ગુજરાતી', 'guj'],
    ['ht', 'Haitian Creole', 'Kreyòl ayisyen', 'hat'],
    ['ha', 'Hausa', 'Hausa', 'hau'],
    ['haw', 'Hawaiian', 'ʻŌlelo Hawaiʻi', 'haw'],
    ['he', 'Hebrew', 'עברית', 'heb'],
    ['hi', 'Hindi', 'हिन्दी', 'hin'],
    ['hmn', 'Hmong', 'Hmoob', 'mww'],
    ['hu', 'Hungarian', 'Magyar', 'hun'],
    ['is', 'Icelandic', 'Íslenska', 'isl'],
    ['ig', 'Igbo', 'Igbo', 'ibo'],
    ['id', 'Indonesian', 'Bahasa Indonesia', 'ind'],
    ['ga', 'Irish', 'Gaeilge', 'gle'],
    ['it', 'Italian', 'Italiano', 'ita'],
    ['ja', 'Japanese', '日本語', 'jpn'],
    ['jv', 'Javanese', 'Basa Jawa', 'jav'],
    ['kn', 'Kannada', 'ಕನ್ನಡ', 'kan'],
    ['kk', 'Kazakh', 'Қазақ', 'kaz'],
    ['km', 'Khmer', 'ខ្មែរ', 'khm'],
    ['rw', 'Kinyarwanda', 'Kinyarwanda', 'kin'],
    ['ko', 'Korean', '한국어', 'kor'],
    ['ku', 'Kurdish', 'Kurdî', 'kmr'],
    ['ky', 'Kyrgyz', 'Кыргызча', 'kir'],
    ['lo', 'Lao', 'ລາວ', 'lao'],
    ['la', 'Latin', 'Latina', 'lat'],
    ['lv', 'Latvian', 'Latviešu', 'lvs'],
    ['lt', 'Lithuanian', 'Lietuvių', 'lit'],
    ['lb', 'Luxembourgish', 'Lëtzebuergesch', 'ltz'],
    ['mk', 'Macedonian', 'Македонски', 'mkd'],
    ['mg', 'Malagasy', 'Malagasy', 'mlg'],
    ['ms', 'Malay', 'Bahasa Melayu', 'zsm'],
    ['ml', 'Malayalam', 'മലയാളം', 'mal'],
    ['mt', 'Maltese', 'Malti', 'mlt'],
    ['mi', 'Maori', 'Māori', 'mri'],
    ['mr', 'Marathi', 'मराठी', 'mar'],
    ['mn', 'Mongolian', 'Монгол', 'mon'],
    ['my', 'Myanmar (Burmese)', 'မြန်မာ', 'mya'],
    ['ne', 'Nepali', 'नेपाली', 'npi'],
    ['no', 'Norwegian', 'Norsk', 'nob'],
    ['ny', 'Nyanja (Chichewa)', 'Chichewa', 'nya'],
    ['or', 'Odia (Oriya)', 'ଓଡ଼ିଆ', 'ori'],
    ['ps', 'Pashto', 'پښتو', 'pus'],
    ['fa', 'Persian', 'فارسی', 'pes'],
    ['pl', 'Polish', 'Polski', 'pol'],
    ['pt', 'Portuguese', 'Português', 'por'],
    ['pa', 'Punjabi', 'ਪੰਜਾਬੀ', 'pan'],
    ['ro', 'Romanian', 'Română', 'ron'],
    ['ru', 'Russian', 'Русский', 'rus'],
    ['sm', 'Samoan', 'Gagana Samoa', 'smo'],
    ['gd', 'Scots Gaelic', 'Gàidhlig', 'gla'],
    ['sr', 'Serbian', 'Српски', 'srp'],
    ['st', 'Sesotho', 'Sesotho', 'sot'],
    ['sn', 'Shona', 'chiShona', 'sna'],
    ['sd', 'Sindhi', 'سنڌي', 'snd'],
    ['si', 'Sinhala', 'සිංහල', 'sin'],
    ['sk', 'Slovak', 'Slovenčina', 'slk'],
    ['sl', 'Slovenian', 'Slovenščina', 'slv'],
    ['so', 'Somali', 'Soomaali', 'som'],
    ['es', 'Spanish', 'Español', 'spa'],
    ['su', 'Sundanese', 'Basa Sunda', 'sun'],
    ['sw', 'Swahili', 'Kiswahili', 'swh'],
    ['sv', 'Swedish', 'Svenska', 'swe'],
    ['tl', 'Tagalog', 'Tagalog', 'tgl'],
    ['tg', 'Tajik', 'Тоҷикӣ', 'tgk'],
    ['ta', 'Tamil', 'தமிழ்', 'tam'],
    ['tt', 'Tatar', 'Татарча', 'tat'],
    ['te', 'Telugu', 'తెలుగు', 'tel'],
    ['th', 'Thai', 'ไทย', 'tha'],
    ['ti', 'Tigrinya', 'ትግርኛ', 'tir'],
    ['tr', 'Turkish', 'Türkçe', 'tur'],
    ['tk', 'Turkmen', 'Türkmen', 'tuk'],
    ['uk', 'Ukrainian', 'Українська', 'ukr'],
    ['ur', 'Urdu', 'اردو', 'urd'],
    ['ug', 'Uyghur', 'ئۇيغۇرچە', 'uig'],
    ['uz', 'Uzbek', 'Oʻzbek', 'uzb'],
    ['vi', 'Vietnamese', 'Tiếng Việt', 'vie'],
    ['cy', 'Welsh', 'Cymraeg', 'cym'],
    ['xh', 'Xhosa', 'isiXhosa', 'xho'],
    ['yi', 'Yiddish', 'ייִדיש', 'yid'],
    ['yo', 'Yoruba', 'Yorùbá', 'yor'],
    ['zu', 'Zulu', 'isiZulu', 'zul'],
  ];

  const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi', 'ku']);
  // Scripts written without spaces between words.
  const UNSPACED = new Set(['ja', 'zh-CN', 'zh-TW', 'yue', 'th', 'lo', 'km', 'my']);

  const LANGS = RAW.map(([code, name, native, t3]) => ({
    code,
    name,
    native,
    t3,
    rtl: RTL.has(code),
    unspaced: UNSPACED.has(code),
  }));
  const BY_CODE = new Map(LANGS.map((l) => [l.code, l]));

  // Map any BCP-47-ish tag (from subtitle tracks, Netflix, YouTube, Intl) to our codes.
  const ALIASES = {
    iw: 'he', jw: 'jv', in: 'id', nb: 'no', nn: 'no', zh: 'zh-CN', 'zh-hans': 'zh-CN',
    'zh-hant': 'zh-TW', 'zh-hk': 'zh-TW', 'zh-sg': 'zh-CN', 'zh-mo': 'zh-TW', cmn: 'zh-CN',
    'zh-yue': 'yue', 'pt-br': 'pt', 'pt-pt': 'pt', 'es-419': 'es', 'es-es': 'es',
    'es-mx': 'es', 'fr-ca': 'fr', 'en-us': 'en', 'en-gb': 'en', fil: 'fil', tl: 'tl',
    jpn: 'ja', eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it',
    por: 'pt', rus: 'ru', kor: 'ko', ara: 'ar', chi: 'zh-CN', zho: 'zh-CN', hin: 'hi',
    tur: 'tr', pol: 'pl', nld: 'nl', dut: 'nl', swe: 'sv', tha: 'th', vie: 'vi', ind: 'id',
    heb: 'he', ukr: 'uk', ell: 'el', gre: 'el', ces: 'cs', cze: 'cs', ron: 'ro', rum: 'ro',
    hun: 'hu', fin: 'fi', dan: 'da', nor: 'no', nob: 'no', msa: 'ms', may: 'ms',
  };

  function normLang(tag) {
    if (!tag) return '';
    const t = String(tag).trim().replace(/_/g, '-').toLowerCase();
    if (ALIASES[t]) return ALIASES[t];
    for (const l of LANGS) if (l.code.toLowerCase() === t) return l.code;
    if (t.startsWith('zh')) {
      if (/(hant|tw|hk|mo)/.test(t)) return 'zh-TW';
      if (/yue/.test(t)) return 'yue';
      return 'zh-CN';
    }
    const base = t.split('-')[0];
    if (ALIASES[base]) return ALIASES[base];
    for (const l of LANGS) if (l.code === base) return l.code;
    return base;
  }

  // Two languages are "the same" for track matching (pt-BR == pt, zh-Hant ~ zh-TW).
  function sameLang(a, b) {
    const x = normLang(a);
    const y = normLang(b);
    if (!x || !y) return false;
    if (x === y) return true;
    return x.split('-')[0] === y.split('-')[0];
  }

  function langInfo(code) {
    return BY_CODE.get(normLang(code)) || { code: normLang(code), name: code, native: code, t3: '', rtl: false, unspaced: false };
  }

  // Wiktionary REST keys results by base language code.
  function wiktionaryKey(code) {
    const c = normLang(code);
    if (c === 'zh-CN' || c === 'zh-TW' || c === 'yue') return 'zh';
    if (c === 'fil') return 'tl';
    if (c === 'no') return 'nb';
    if (c === 'sr' || c === 'hr' || c === 'bs') return 'sh'; // one "Serbo-Croatian" section
    return c.split('-')[0];
  }

  // English Wiktionary's section names (smaller languages come grouped under "other" by name).
  const WIKI_NAMES = {
    no: ['Norwegian Bokmål', 'Norwegian', 'Norwegian Nynorsk'],
    sr: ['Serbo-Croatian'], hr: ['Serbo-Croatian'], bs: ['Serbo-Croatian'],
    'zh-CN': ['Chinese'], 'zh-TW': ['Chinese'], yue: ['Chinese', 'Cantonese'],
    fil: ['Tagalog'], tl: ['Tagalog'], my: ['Burmese'], ny: ['Chichewa'], or: ['Odia'], gd: ['Scottish Gaelic'],
    st: ['Sotho', 'Southern Sotho'], ku: ['Northern Kurdish', 'Central Kurdish', 'Kurdish'], hmn: ['Hmong', 'White Hmong'],
    fy: ['West Frisian'], ht: ['Haitian Creole'], mn: ['Mongolian'], ms: ['Malay'], sw: ['Swahili'],
  };
  function wiktionaryNames(code) {
    const c = normLang(code);
    return WIKI_NAMES[c] || [langName(c).replace(/ \(.*\)/, '')];
  }

  // ---------- word keys ----------
  // One key per word however it is written: case, compatibility forms (ｶﾀｶﾅ, ＡＢＣ), curly
  // apostrophes, invisible joiners, and marks that are optional in normal writing
  // (Arabic harakat and tatweel, Hebrew niqqud, Cyrillic stress accents, Armenian
  // emphasis/question marks). Letters that change meaning (ё, ß, Turkish ı/i, Greek accents,
  // Vietnamese tones, Indic vowel signs) are kept.
  const INVISIBLE = /[\u00ad\u200b-\u200f\u2060\ufeff]/g;
  const EDGE = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;
  const ARABIC_MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e8\u06ea-\u06ed\u0640]/g;
  const HEBREW_MARKS = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g;
  const PERSO = new Set(['fa', 'ur', 'ps', 'sd', 'ug', 'ku']);
  const CYRILLIC_STRESS = new Set(['ru', 'uk', 'be', 'kk', 'ky', 'tg', 'tt', 'mn', 'sr']);

  function wordKey(w, lang) {
    const code = normLang(lang);
    const base = code.split('-')[0];
    let s = String(w == null ? '' : w).normalize('NFKC').replace(INVISIBLE, '').replace(/[\u2018\u2019\u02bc\uff07]/g, "'");
    if (/[\u0600-\u06ff]/.test(s)) {
      s = s.replace(ARABIC_MARKS, '');
      if (PERSO.has(base)) s = s.replace(/[\u064a\u0649]/g, '\u06cc').replace(/\u0643/g, '\u06a9');
    }
    if (base === 'he' && /[\u0591-\u05c7]/.test(s)) s = s.replace(HEBREW_MARKS, '');
    if (/[\u0400-\u04ff]/.test(s) && /[\u0300\u0301]/.test(s.normalize('NFD'))) {
      // Stress marks in learner texts (моло́ко). Bulgarian/Macedonian ѝ is a word of its own.
      const grave = CYRILLIC_STRESS.has(base);
      s = s.normalize('NFD').replace(grave ? /[\u0300\u0301]/g : /\u0301/g, '').normalize('NFC');
    }
    if (/[\u0530-\u058f]/.test(s)) s = s.replace(/[\u055b-\u055e]/g, '');
    s = s.replace(EDGE, '');
    try {
      s = s.toLocaleLowerCase(base === 'tr' || base === 'az' || base === 'lt' ? base : code || undefined);
    } catch {
      s = s.toLowerCase();
    }
    return s;
  }

  function langName(code) {
    return langInfo(code).name;
  }

  // The encoding older text files were saved in, by language (windows-1252 for the rest).
  const OLD_ENCODING = {};
  for (const [enc, langs] of Object.entries({
    'windows-1250': 'pl cs sk hu sl hr bs ro sq',
    'windows-1251': 'ru uk be bg mk sr kk ky mn tg tt',
    'windows-1253': 'el',
    'windows-1254': 'tr az',
    'windows-1255': 'he yi',
    'windows-1256': 'ar fa ur',
    'windows-1257': 'lt lv et',
    'windows-1258': 'vi',
    'windows-874': 'th',
    shift_jis: 'ja',
    'euc-kr': 'ko',
    gb18030: 'zh-CN',
    big5: 'zh-TW yue',
  }))
    for (const l of langs.split(' ')) OLD_ENCODING[l] = enc;

  /** UTF-16 without its mark: subtitles and word lists have many ASCII characters (digits, spaces,
   *  line ends), whose other byte is 0. No other encoding has those. */
  function utf16Without(b) {
    const zeros = [0, 0]; // at even places (big-endian), at odd ones
    const n = Math.min(b.length, 1 << 16);
    for (let i = 0; i < n; i++) if (!b[i]) zeros[i & 1]++;
    const [be, le] = zeros;
    if (be + le < n / 20) return '';
    return le > be * 2 ? 'utf-16le' : be > le * 2 ? 'utf-16be' : '';
  }

  /** Cyrillic in windows-1251: most letters are above ASCII (in a Latin script few are), and the
   *  commonest ones (о е а и н т) are a good part of them, which they aren't in Greek. Hebrew has
   *  neither capitals (0xC0-0xDF) nor letters where ы ь э ю я are (0xFB-0xFF). */
  function looks1251(b) {
    let ascii = 0;
    let high = 0;
    let common = 0;
    let notHebrew = false;
    for (const c of b) {
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) ascii++;
      else if (c >= 0xc0) {
        high++;
        if (c < 0xe0 || c > 0xfa) notHebrew = true;
        const low = c | 0x20; // capitals too
        if (low === 0xe0 || low === 0xe5 || low === 0xe8 || low === 0xed || low === 0xee || low === 0xf2) common++;
      }
    }
    return notHebrew && high >= 8 && high > ascii && common > high * 0.35;
  }

  /**
   * The text of a file someone opened (its bytes), `lang` being the language it is likely in: by
   * its byte-order mark, else UTF-8, else the language's older encoding. A Cyrillic file opened
   * while learning a language in the Latin script is read as Cyrillic.
   */
  function decodeText(bytes, lang) {
    const b = new Uint8Array(bytes);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    const wide = utf16Without(b);
    if (wide) return new TextDecoder(wide).decode(b);
    const text = new TextDecoder().decode(b);
    const bad = text.split('\uFFFD').length - 1;
    if (!bad) return text;
    // A few broken letters in good UTF-8 don't make it another encoding.
    const good = (text.match(/[^\x00-\x7F\uFFFD]/g) || []).length;
    if ((b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) || good > bad * 10) return text;
    const old = OLD_ENCODING[normLang(lang)] || 'windows-1252';
    return new TextDecoder(/125[02478]$/.test(old) && looks1251(b) ? 'windows-1251' : old).decode(b);
  }

  // ---------- how much of a video is known ----------
  // Capitals mean something else there (German nouns), so they don't tell a name.
  const CAPS_MEAN_NOUNS = new Set(['de', 'lb']);
  const SENTENCE_START = /[.!?…:;\n¿¡"«»“”„()[\]—–]|(^|\s)-/;

  /** Is this piece of a line a word someone says? Not the words of "[music]" (w: false). */
  const said = (x) => !!x.k && x.w !== false;

  /** The words that are names in these lines (each a list of tokenize()'s { t, k }): written with a
   *  capital inside a sentence at least twice, and never in small letters. Set of keys. */
  function namesIn(lines, lang) {
    const names = new Map();
    const base = normLang(lang).split('-')[0];
    if (CAPS_MEAN_NOUNS.has(base)) return new Set();
    const small = new Set();
    let caps = 0; // capitals inside sentences, and all words there: many of them is a way of writing, not names
    let all = 0;
    for (const toks of lines) {
      const words = toks.filter(said);
      if (words.length > 1 && words.every((x) => x.t === x.t.toUpperCase())) continue; // a shouted line (or no capitals at all)
      let gap = '\n';
      const here = [];
      let inside = 0;
      for (const x of toks) {
        if (!said(x)) {
          gap += x.t;
          continue;
        }
        const first = x.t[0];
        const start = SENTENCE_START.test(gap);
        if (!start) inside++;
        if (first !== first.toUpperCase()) small.add(x.k);
        else if (first !== first.toLowerCase() && x.k.length > 1 && !(base === 'en' && /^i['’]/.test(x.k)) && !start) here.push(x.k);
        gap = '';
      }
      if (inside > 2 && here.length > inside / 2) continue; // A Line Like This One
      caps += here.length;
      all += inside;
      for (const k of here) names.set(k, (names.get(k) || 0) + 1);
    }
    if (all > 8 && caps > all * 0.35) return new Set(); // (With Small Words Between, as Song Titles are Written)
    return new Set([...names].filter(([k, n]) => n > 1 && !small.has(k)).map(([k]) => k));
  }

  /** Is this the video to show "Before you watch" on, the one time it is offered? Only one at its
   *  start that you know well enough to follow and not so well that it adds nothing (60 to 85%),
   *  never a live stream, a short clip or an ad. v: { pct, lines, live, made, ad, at, dur (s) } */
  const offersKeyWords = (v) => v.pct >= 60 && v.pct <= 85 && v.lines >= 20 && !v.live && !v.made && !v.ad && v.at < 5 && v.dur >= 60 && v.dur !== Infinity;

  /** How much of these lines is known, the one count for every screen: each spoken word counts, and
   *  known, ignored and names are known. statusOf(key): 0 new, 1 learning, 2 known, 3 ignored.
   *  { pct, total, known, fresh: Set of new words, i1: lines with one new word, lines: [{ fresh, learning }],
   *  counts: Map word → times said, without the names, sure: how many were names } */
  function countKnown(lines, lang, statusOf) {
    const names = namesIn(lines, lang);
    const out = { pct: 0, total: 0, known: 0, fresh: new Set(), i1: 0, lines: [], counts: new Map(), sure: 0 };
    for (const toks of lines) {
      const here = new Set();
      let learning = 0;
      for (const x of toks) {
        if (!said(x)) continue;
        out.total++;
        if (names.has(x.k)) out.sure++;
        else out.counts.set(x.k, (out.counts.get(x.k) || 0) + 1);
        const s = statusOf(x.k);
        if (s === 2 || s === 3 || (!s && names.has(x.k))) out.known++;
        else if (s === 1) learning++;
        else here.add(x.k);
      }
      for (const k of here) out.fresh.add(k);
      if (here.size === 1) out.i1++;
      out.lines.push({ fresh: here.size, learning });
    }
    if (out.total) out.pct = Math.round((out.known / out.total) * 100);
    return out;
  }

  /** A video first watched a month or more ago whose words you know better now, or null. r: a recent
   *  entry as recent.list gives it, { first: { known, at }, now }. → { was, now, when: "in September" (with the year when
   *  it is another one), short: "in Sep", or "in 2025" (it has to fit on a small card) } */
  function thenAndNow(r, at = Date.now()) {
    const f = r && r.first;
    const now = r && r.now;
    if (!f || now == null || !(at - f.at >= 30 * 864e5) || now - f.known < 3) return null;
    const d = new Date(f.at);
    const y = d.getFullYear() === new Date(at).getFullYear() ? {} : { year: 'numeric' };
    const say = (month) => 'in ' + d.toLocaleDateString('en', { month, ...y });
    return { was: f.known, now, when: say('long'), short: y.year ? 'in ' + d.getFullYear() : say('short') };
  }

  // What to search YouTube for, by level: [for beginners, a step up], in the language itself, so the
  // videos are spoken in it. Languages not here are asked for in English.
  const FIND_WORDS = {
    ar: ['العربية للمبتدئين', 'العربية المستوى المتوسط'],
    cs: ['čeština pro začátečníky', 'čeština pro cizince B1'],
    da: ['dansk for begyndere', 'dansk for udlændinge B1'],
    de: ['Deutsch für Anfänger', 'Deutsch lernen B1'],
    el: ['ελληνικά για αρχάριους', 'ελληνικά B1'],
    en: ['English for beginners', 'intermediate English'],
    es: ['español para principiantes', 'español intermedio'],
    fr: ['français pour débutants', 'français intermédiaire'],
    id: ['bahasa Indonesia untuk pemula', 'bahasa Indonesia BIPA B1'],
    it: ['italiano per principianti', 'italiano intermedio'],
    ja: ['日本語 初心者', '日本語 中級'],
    ko: ['한국어 초급', '한국어 중급'],
    nl: ['Nederlands voor beginners', 'Nederlands B1'],
    no: ['norsk for nybegynnere', 'norsk B1'],
    pl: ['polski dla początkujących', 'polski B1'],
    pt: ['português para iniciantes', 'português intermediário'],
    ru: ['русский для начинающих', 'медленный русский'],
    sv: ['svenska för nybörjare', 'lätt svenska'],
    tr: ['yabancılar için Türkçe A1', 'yabancılar için Türkçe B1'],
    uk: ['українська для початківців', 'українська для іноземців B1'],
    vi: ['tiếng Việt cho người mới bắt đầu', 'tiếng Việt trung cấp'],
    'zh-CN': ['初级中文', '中级中文'],
    'zh-TW': ['初級中文', '中級中文'],
  };
  /** The search for videos in a language at a level (0 to 5; none picked: anything in it). */
  function findWords(lang, level) {
    const i = langInfo(lang);
    if (!(level >= 0 && level <= 2)) return i.native || i.name;
    const own = FIND_WORDS[i.code];
    const name = i.name.replace(/ \(.*\)/, '');
    return level < 2 ? (own ? own[0] : `learn ${name} for beginners`) : own ? own[1] : `${name} slow and easy listening`;
  }

  SL.LANGS = LANGS;
  SL.namesIn = namesIn;
  SL.offersKeyWords = offersKeyWords;
  SL.thenAndNow = thenAndNow;
  SL.countKnown = countKnown;
  SL.findWords = findWords;
  SL.decodeText = decodeText;
  SL.normLang = normLang;
  SL.sameLang = sameLang;
  SL.langInfo = langInfo;
  SL.langName = langName;
  SL.wiktionaryKey = wiktionaryKey;
  SL.wiktionaryNames = wiktionaryNames;
  SL.wordKey = wordKey;
})(typeof globalThis !== 'undefined' ? globalThis : self);
