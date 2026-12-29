// Which episodes a rule wants and which release it may take. The same rules as the app's own
// (app/src/lib/auto-download/episodes.ts and profiles.ts); app/tests/server-episode-rules.test.ts
// holds the two next to each other. Nothing in here asks the network or the disk.

const PREFER_POINTS = 10;
const SMALLEST = 10 * 1024 * 1024;
const NOT_READY = /\b(?:rd|ad|pm|dl|tb|oc)\s*download\b|\buncached\b|[⬇⏳⌛⏬🔽☁]/iu;

export const grabKey = (id, season, episode) => `${id}:S${season}E${episode}`;

/** Every episode with a number and a date, specials left out. */
function dated(meta) {
  const out = [];
  for (const v of Array.isArray(meta?.videos) ? meta.videos : []) {
    const episode = v?.episode ?? v?.number;
    const rel = Date.parse(v?.released ?? v?.firstAired ?? "");
    if (typeof v?.season !== "number" || typeof episode !== "number" || v.season < 1 || !Number.isFinite(rel)) continue;
    out.push({ season: v.season, episode, rel, videoId: v.id, name: v.name ?? v.title });
  }
  return out;
}

export function nextAirDate(meta, now = Date.now()) {
  const coming = dated(meta).filter((e) => e.rel > now).map((e) => e.rel);
  return coming.length ? coming.reduce((a, b) => Math.min(a, b)) : null;
}

/**
 * The season a rule "until the season ends" is about, or null while none can be told: between two
 * seasons, before the next one has a date.
 */
export function seasonOf(rule, meta, now = Date.now()) {
  if (rule.stop.season != null) return rule.stop.season;
  const every = dated(meta).sort((a, b) => a.rel - b.rel || a.season - b.season);
  const all = rule.episodes === "all";
  const aired = every.filter((e) => e.rel <= now && (all || e.rel >= rule.addedAt));
  const latest = aired.length ? aired.reduce((most, e) => Math.max(most, e.season), 0) : null;
  if (all && latest !== null) return latest;
  if (aired.length && !rule.grabbedKeys.length) return aired[0].season;
  return every.find((e) => e.rel > now)?.season ?? latest;
}

/** How many more this rule may take. */
export const left = (rule) =>
  rule.stop?.kind === "count" ? Math.max(0, rule.stop.value - (rule.grabbedCount - (rule.stop.from ?? rule.grabbedCount))) : Infinity;

/** The episodes that are out, that the rule wants, and that nobody has yet. Oldest first. */
export function wantedEpisodes(rule, meta, has, now = Date.now()) {
  let pool = dated(meta).filter((e) => e.rel <= now && (rule.episodes === "all" || e.rel >= rule.addedAt));
  if (rule.stop?.kind === "seasonEnd") {
    const season = seasonOf(rule, meta, now);
    pool = pool.filter((e) => e.season === season);
  }
  pool.sort((a, b) => a.season - b.season || a.episode - b.episode);
  const taken = new Set(rule.grabbedKeys);
  const most = left(rule);
  const out = [];
  for (const e of pool) {
    if (out.length >= most) break;
    const key = grabKey(rule.id, e.season, e.episode);
    if (taken.has(key) || has(e.season, e.episode)) continue;
    taken.add(key);
    out.push({ season: e.season, episode: e.episode, videoId: e.videoId, name: e.name });
  }
  return out;
}

export function heightFromText(text) {
  const s = text.toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(s)) return 2160;
  if (/\b1440p\b/.test(s)) return 1440;
  if (/\b1080[pi]\b/.test(s)) return 1080;
  if (/\b720p\b/.test(s)) return 720;
  if (/\b(576p|480p|sd|dvdrip)\b/.test(s)) return 480;
  return null;
}

const spaced = (text) => ` ${text.toLowerCase().replace(/[._\-[\]()]+/g, " ").replace(/\s+/g, " ").trim()} `;

/** { allowed, score } of one release under the download profiles. */
export function judge(profiles, text, height = heightFromText(text)) {
  const words = spaced(text);
  let allowed = true;
  let score = 0;
  for (const { kind, value } of profiles.flatMap((p) => (Array.isArray(p?.conditions) ? p.conditions : []))) {
    if (kind === "maxResolution" || kind === "minResolution") {
      if (typeof value !== "number" || value <= 0) continue;
      if (kind === "maxResolution" ? height !== null && height > value : height === null || height < value) allowed = false;
      continue;
    }
    const term = typeof value === "string" ? spaced(value).trim() : "";
    if (typeof value !== "string" || !value.trim()) continue;
    const there = term.length > 0 && words.includes(` ${term} `);
    if ((kind === "require" && !there) || (kind === "block" && there)) allowed = false;
    if (there && kind === "prefer") score += PREFER_POINTS;
    if (there && kind === "avoid") score -= PREFER_POINTS;
  }
  return { allowed, score };
}

/** The profiles that count for a rule: those for every download, for automatic ones, and its own. */
export const profilesFor = (profiles, rule) =>
  (Array.isArray(profiles) ? profiles : []).filter((p) => p && typeof p === "object" && (p.id === rule.profileId || p.scope === "all" || p.scope === "automatic"));

const line = (...parts) => parts.filter((p) => typeof p === "string" && p).join(" ").replace(/\s+/g, " ").trim();

/** False when the name says that this is another episode, or a whole season. */
function rightEpisode(text, season, episode) {
  const named = [...text.matchAll(/\bs(\d{1,2})[ ._-]*e(\d{1,4})(\s*-\s*e?\d{1,4}\b)?/gi)];
  return !named.length || named.some((m) => Number(m[1]) === season && Number(m[2]) === episode && !m[3]);
}

/**
 * The streams the server can fetch by itself, best first: a plain web address of the right episode.
 * Torrents and lists in pieces are left for an open page, which has the app's own ways for them.
 */
export function rank(streams, { rule, profiles, season, episode }) {
  const out = [];
  for (const s of streams) {
    if (!s || typeof s !== "object" || typeof s.url !== "string" || s.ytId || s.externalUrl || s.infoHash) continue;
    if (!/^https?:\/\/[^/]/i.test(s.url) || !URL.canParse(s.url) || /\.(m3u8|mpd)$/i.test(new URL(s.url).pathname)) continue;
    const hints = s.behaviorHints && typeof s.behaviorHints === "object" ? s.behaviorHints : {};
    const all = line(s.name, s.title, s.description);
    const file = line(hints.filename ?? hints.fileName);
    const release = file || line(s.title, s.description, s.name);
    if (NOT_READY.test(all) || /\bsample\b/i.test(file) || !rightEpisode(release, season, episode)) continue;
    if (typeof hints.videoSize === "number" && hints.videoSize < SMALLEST) continue;
    // Unknown counts as the smallest, the way the app shows it as SD.
    const named = heightFromText(file) ?? heightFromText(all);
    const height = named ?? 480;
    if (rule.maxHeight !== null && height > rule.maxHeight) continue;
    const { allowed, score } = judge(profiles, release, height);
    if (!allowed) continue;
    const given = hints.proxyHeaders?.request ?? hints.headers;
    out.push({ url: s.url, headers: given && typeof given === "object" && !Array.isArray(given) ? given : {}, label: named === null ? s.from : `${named === 2160 ? "4K" : `${named}p`} · ${s.from}`, height, score });
  }
  return out.map((s, n) => ({ ...s, n })).sort((a, b) => b.score - a.score || b.height - a.height || a.n - b.n);
}
