// New episodes while Pier is closed. An open page follows the rules under Downloads by itself; when
// no page is open and the owner switched this on, the server follows them and saves what is new.
// It only takes what is a plain web address. What needs the app itself waits for the next page.
import { HttpError } from "./http.js";
import { grabKey, left, nextAirDate, profilesFor, rank, seasonOf, wantedEpisodes } from "./episode-rules.js";
import { SPARE } from "./local.js";
import { isPlaylist } from "./playlist.js";
import { openSealed } from "./sealed.js";
import { cleanRequestHeaders } from "./upstream.js";

const RULES = "harbor.auto-download.v1";
const EVERY_MIN = [15, 30, 60, 180, 360, 720, 1440];
const FIRST_LOOK_MS = 60_000;
const TICK_MS = 60_000;
const ANSWER = 12 * 1024 * 1024;
const PATIENCE_MS = 25_000;
const MOST_AT_ONCE = 10;
const MOST_CHECKED = 8;
const TRIES = 3;
const SMALLEST = 10 * 1024 * 1024;
const MOST_ADDONS = 200;
/** What saved.js says when there is no room: that is not the fault of the address. */
const NO_ROOM = /space (?:for|left for) saved files|disk of the server/i;

const text = (value, most) => (typeof value === "string" && value.length <= most ? value : "");
const texts = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.length <= 200).slice(0, 200) : []);

function parsed(value, empty) {
  try {
    return JSON.parse(value) ?? empty;
  } catch {
    return empty;
  }
}

/** A rule as it is saved, with the app's own answers for what is missing. Null when it is none. */
function readRule(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id) return null;
  return {
    ...raw,
    addedAt: Number.isFinite(raw.addedAt) ? raw.addedAt : Date.now(),
    maxHeight: typeof raw.maxHeight === "number" ? raw.maxHeight : null,
    grabbedKeys: Array.isArray(raw.grabbedKeys) ? raw.grabbedKeys : [],
    grabbedCount: typeof raw.grabbedCount === "number" ? raw.grabbedCount : 0,
  };
}

/** One add-on as the page handed it over: its name, and for each thing it answers, where and for what. */
function readWay(raw) {
  const part = (p) => {
    const address = text(p?.address, 16_384);
    if (!/^https?:\/\/[^/]/i.test(address) || !address.includes("{type}") || !address.includes("{id}")) return null;
    const kinds = (Array.isArray(p.kinds) ? p.kinds : []).slice(0, 20).map((k) => ({ types: texts(k?.types), prefixes: texts(k?.prefixes) }));
    return { address, kinds };
  };
  const way = { name: text(raw?.name, 200) || "Add-on", stream: part(raw?.stream), meta: part(raw?.meta) };
  return way.stream || way.meta ? way : null;
}

/** Under which type an add-on takes this id, or null. */
function typeFor(part, id) {
  const types = (part?.kinds ?? []).filter((k) => !k.prefixes.length || k.prefixes.some((p) => id.startsWith(p))).flatMap((k) => k.types);
  return types.includes("series") ? "series" : (types.find((t) => t === "anime") ?? null);
}

const addressOf = (part, type, id) => part.address.replace("{type}", () => encodeURIComponent(type)).replace("{id}", () => encodeURIComponent(id));

export async function createNewEpisodes({ config, store, saved, upstream, pages, log = console, now = Date.now }) {
  const state = await openSealed(config.data, "episodes.bin", { on: false, ways: [], looked: {}, mine: [], lookedAt: 0, last: null }, log);
  const own = state.value;
  let running = null;
  let stop = new AbortController();
  let closed = false;

  // --- what the app saved ---

  const readList = () => {
    const list = parsed(store.get(RULES)?.value, []);
    return Array.isArray(list) ? list : [];
  };
  const ruleOf = (id) => readRule(readList().find((r) => r?.id === id));

  function schedule() {
    const raw = parsed(store.get(`${RULES}.schedule`)?.value, {});
    return { enabled: raw.enabled !== false, every: (EVERY_MIN.includes(raw.intervalMinutes) ? raw.intervalMinutes : 360) * 60_000 };
  }

  /** Changes one rule and leaves the others as they are, also when a page writes at the same moment. */
  async function change(id, edit) {
    for (let turn = 0; turn < 5; turn += 1) {
      const at = store.get(RULES);
      const list = readList();
      const rule = readRule(list.find((r) => r?.id === id));
      if (!rule) return;
      const next = JSON.stringify(list.map((r) => (r?.id === id ? { ...r, ...edit(rule) } : r)));
      if ((await store.write(RULES, next, at.rev, "server")).ok) return;
    }
  }

  // --- asking the add-ons ---

  async function ask(address) {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(PATIENCE_MS)]);
    const answer = await upstream.read(address, { signal }, ANSWER).catch(() => null);
    if (answer?.status !== 200) return null;
    return parsed(answer.body.toString("utf8"), null);
  }

  async function seriesOf(rule) {
    const imdb = [rule.id, rule.imdbId].find((id) => /^tt\d+$/.test(id ?? "")) ?? null;
    const id = imdb ?? rule.id;
    const good = (meta) => (meta && typeof meta === "object" && Array.isArray(meta.videos) && meta.videos.length ? { ...meta, id: text(meta.id, 500) || id } : null);
    if (imdb) {
      const meta = good((await ask(`${config.cinemeta}/meta/series/${imdb}.json`))?.meta);
      if (meta) return { meta, imdb };
    }
    for (const way of own.ways) {
      const type = typeFor(way.meta, id);
      const meta = type && good((await ask(addressOf(way.meta, type, id)))?.meta);
      if (meta) return { meta, imdb };
    }
    return { meta: null, imdb };
  }

  async function streamsOf(ids) {
    const lists = await Promise.all(
      own.ways.map(async (way) => {
        const id = ids.find((i) => typeFor(way.stream, i));
        const list = id && (await ask(addressOf(way.stream, typeFor(way.stream, id), id)))?.streams;
        return (Array.isArray(list) ? list : []).slice(0, 500).map((s) => ({ ...s, from: way.name }));
      }),
    );
    return lists.flat();
  }

  /**
   * The first bytes, so a page that says "not ready" or a short stand-in is not saved as an episode.
   * Null when it does not work, otherwise its size, or 0 when nobody says.
   */
  async function works({ url, headers }) {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(PATIENCE_MS)]);
    let answer;
    try {
      answer = await upstream.open(url, { headers: { ...cleanRequestHeaders(headers, true), range: "bytes=0-1023" }, given: true, raw: true, signal });
      if (answer.status !== 200 && answer.status !== 206) return null;
      const total = Number(answer.status === 206 ? /\/(\d+)$/.exec(answer.headers["content-range"] ?? "")?.[1] : answer.headers["content-length"]);
      if (total && total < SMALLEST) return null;
      for await (const chunk of answer.stream) {
        const start = chunk.subarray(0, 512).toString("latin1");
        return isPlaylist(start) || /^\s*[<{[]/.test(start) ? null : total || 0;
      }
      return null;
    } catch {
      return null;
    } finally {
      answer?.close();
    }
  }

  async function find(rule, series, wanted) {
    const { meta, imdb } = series;
    const { season, episode } = wanted;
    const ids = [...new Set([imdb && `${imdb}:${season}:${episode}`, text(wanted.videoId, 500), `${rule.id}:${season}:${episode}`])].filter(Boolean);
    const profiles = profilesFor(parsed(store.get(`${RULES}.profiles`)?.value, []), rule);
    for (const pick of rank(await streamsOf(ids), { rule, profiles, season, episode }).slice(0, MOST_CHECKED)) {
      if (stop.signal.aborted) return null;
      const size = await works(pick);
      if (size === null) continue;
      const number = `S${season} · E${String(episode).padStart(2, "0")}`;
      const request = {
        kind: "video", metaId: meta.id, title: text(meta.name, 300) || rule.title || "Download", subtitle: wanted.name ? `${number} · ${wanted.name}`.slice(0, 300) : number,
        poster: text(meta.poster, 4000) || text(rule.poster, 4000) || null, season, episode, streamLabel: pick.label, url: pick.url, headers: pick.headers,
        extra: { sourceRef: null, torrentInfoHash: null, torrentFileIdx: null },
      };
      return { request, size };
    }
    return null;
  }

  // --- one look ---

  /** True while the server may go on: nobody opened a page, the switch is on, and it is not stopping. */
  const mayGoOn = () => !closed && !stop.signal.aborted && own.on && saved.on && pages() === 0;
  /** A rule the server can follow. One that asks first, or skips filler, needs the app. */
  const canFollow = (rule) => rule && (rule.type ?? "series") === "series" && !rule.askFirst && !(rule.skipFiller && /^kitsu:/.test(rule.id));

  /** Room for `size` more, next to what is still arriving: two that each fit may not fit together. */
  async function room(size = 1) {
    const { limitBytes, usedBytes, freeBytes, items } = await saved.route("GET", "/api/saved");
    const coming = items
      .filter((i) => i.status === "queued" || i.status === "downloading")
      .reduce((sum, i) => sum + Math.max(0, (i.totalBytes ?? own.mine.find((m) => m.id === i.id)?.size ?? 0) - i.receivedBytes), 0);
    return freeBytes >= SPARE + coming + size && !(limitBytes > 0 && usedBytes + coming + size > limitBytes);
  }

  async function follow(id, budget) {
    const rule = ruleOf(id);
    if (!canFollow(rule)) return;
    const series = await seriesOf(rule);
    if (!mayGoOn()) return;
    if (!series.meta) {
      own.looked[id] = now();
      return change(id, () => ({ lastError: "couldn't load episodes" }));
    }
    const names = new Set([id, series.meta.id]);
    const { items } = await saved.route("GET", "/api/saved");
    // One that failed before is not "there". The own ones among them are in `mine`.
    const has = (season, episode) => items.some((i) => i.kind === "video" && i.status !== "error" && names.has(i.metaId) && i.season === season && i.episode === episode);
    const again = own.mine.filter((m) => m.rule === id && m.tries < TRIES && items.some((i) => i.id === m.id && i.status === "error"));
    if (rule.stop?.kind === "count" && rule.stop.from == null) await change(id, (r) => ({ stop: { ...r.stop, from: r.grabbedCount } }));
    if (rule.stop?.kind === "seasonEnd" && rule.stop.season == null) {
      const season = seasonOf(rule, series.meta, now());
      // Noted as the app does it, so the rule ends with this season and not with the next one.
      if (season !== null) await change(id, (r) => (r.stop?.kind === "seasonEnd" && r.stop.season == null ? { stop: { ...r.stop, season } } : {}));
    }
    const wanted = [
      ...again.map((m) => ({ ...(series.meta.videos.find((v) => v?.season === m.season && (v.episode ?? v.number) === m.episode) ?? {}), season: m.season, episode: m.episode, again: m })),
      ...wantedEpisodes(ruleOf(id) ?? rule, series.meta, has, now()),
    ];
    let looked = 0;
    let found = 0;
    let full = false;
    let more = false;
    for (const episode of wanted) {
      if (budget.left <= 0) {
        more = true;
        break;
      }
      if (!(await room())) {
        full = true;
        break;
      }
      // Read again each time: somebody may have changed or removed the rule in the meantime.
      const fresh = ruleOf(id);
      if (!mayGoOn() || !canFollow(fresh)) return;
      if (!episode.again && left(fresh) <= 0) break;
      looked += 1;
      const pick = await find(fresh, series, { ...episode, videoId: episode.videoId ?? episode.id });
      if (!mayGoOn() || !ruleOf(id)) return;
      if (!pick) continue;
      found += 1;
      if (!(await room(Math.max(1, pick.size)))) {
        full = true;
        break;
      }
      budget.left -= 1;
      try {
        await take(id, episode, pick);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        full = error.status === 507;
        if (full) break;
      }
    }
    if (more) return; // the rest of this rule comes at the next look, not a whole turn later
    own.looked[id] = now();
    await change(id, () => ({
      lastCheckedAt: now(),
      nextAirDate: nextAirDate(series.meta, now()),
      lastError: full ? "no room on the server" : looked && !found ? "no sources found" : null,
    }));
  }

  async function take(id, { season, episode, again }, { request, size }) {
    const item = await saved.route("POST", "/api/saved/add", request);
    if (again) {
      Object.assign(again, { tries: again.tries + 1, size });
    } else {
      const key = grabKey(id, season, episode);
      own.mine.push({ id: item.id, rule: id, season, episode, size, tries: 1 });
      await change(id, (r) => (r.grabbedKeys.includes(key) ? {} : { grabbedKeys: [...r.grabbedKeys, key], grabbedCount: r.grabbedCount + 1, lastGrabbed: `S${season}E${episode}` }));
    }
    own.last = { title: request.title, season, episode, at: now() };
    await state.save();
  }

  /** What was tried for nothing because there was no room did not count as a try. */
  async function tidy() {
    const { items } = await saved.route("GET", "/api/saved");
    const rules = new Set(readList().map((r) => r?.id));
    own.mine = own.mine.filter((m) => {
      const item = items.find((i) => i.id === m.id);
      if (item?.status === "error" && NO_ROOM.test(item.error ?? "")) m.tries = Math.min(m.tries, TRIES - 1);
      return item && item.status !== "done" && rules.has(m.rule);
    });
    for (const id of Object.keys(own.looked)) if (!rules.has(id)) delete own.looked[id];
  }

  async function run(all) {
    const { enabled, every } = schedule();
    if (!mayGoOn() || !enabled) return;
    const list = readList().map(readRule).filter(canFollow);
    // With a little slack, so a look that took a minute does not move the next one further away.
    const due = list.filter((r) => {
      const since = now() - Math.max(r.lastCheckedAt ?? 0, own.looked[r.id] ?? 0);
      return all || since >= every - TICK_MS || since < 0; // below zero: the clock was put back
    });
    if (!due.length || !own.ways.length) return;
    await tidy();
    // Many add-ons give an address that works for a few hours only, so few of them wait at a time.
    const { items } = await saved.route("GET", "/api/saved");
    const waiting = own.mine.filter((m) => items.some((i) => i.id === m.id && ["queued", "downloading"].includes(i.status))).length;
    const budget = { left: MOST_AT_ONCE - waiting };
    for (const { id } of due) {
      if (!mayGoOn() || budget.left <= 0) break;
      await follow(id, budget);
    }
    own.lookedAt = now();
    await state.save();
  }

  /** Follows the rules once. `all` also takes those whose turn has not come. */
  function look(all = false) {
    if (closed) return Promise.resolve();
    running ??= run(all)
      .catch((error) => log.warn(`Looking for new episodes stopped: ${error.code ?? error.name}`))
      .finally(() => (running = null));
    return running;
  }

  const first = setTimeout(look, FIRST_LOOK_MS);
  const ticks = setInterval(look, TICK_MS);
  first.unref();
  ticks.unref();

  const shown = () => ({
    on: own.on,
    can: saved.on,
    rules: readList().map(readRule).filter(canFollow).length,
    addons: own.ways.length,
    paused: !schedule().enabled,
    lookedAt: own.lookedAt || null,
    last: own.last,
  });

  return {
    look,
    async route(method, path, body) {
      if (method === "GET" && path === "/api/episodes") return shown();
      if (method !== "POST") return null;
      if (path === "/api/episodes/on") {
        if (typeof body.on !== "boolean") throw new HttpError(400, "On or off?");
        own.on = body.on;
        if (!own.on) {
          stop.abort();
          await running;
          stop = new AbortController();
        }
        await state.save();
        return shown();
      }
      if (path === "/api/episodes/ways") {
        if (!Array.isArray(body.ways) || body.ways.length > MOST_ADDONS) throw new HttpError(400, "Which add-ons?");
        own.ways = body.ways.map(readWay).filter(Boolean);
        await state.save();
        return { ok: true };
      }
      return null;
    },
    async stop() {
      closed = true;
      clearTimeout(first);
      clearInterval(ticks);
      stop.abort();
      await running;
      await state.save();
    },
  };
}
