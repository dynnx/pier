// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as adult from "../src/lib/addons-store/adult-filter.ts";
import * as forAdults from "../src/lib/streams/for-adults.ts";
import { SHARED_SETTINGS } from "../src/lib/cloud/settings-lines.ts";
import { restoreSettingsBackup } from "../src/lib/settings/backup-restore.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { loadEffective, MIRROR_KEY, SHARED_KEY } from "../src/lib/settings/profile-store.ts";
import type { Settings } from "../src/lib/settings/types.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const saved = (over: Partial<Settings>, key = SHARED_KEY) =>
  JSON.stringify({ ...DEFAULT, ...over, _savedAt: 10, _savedSource: key });
const here = (raw: string | null) => {
  localStorage.clear();
  if (raw == null) return;
  localStorage.setItem(SHARED_KEY, raw);
  localStorage.setItem(MIRROR_KEY, raw);
};
const on = () => loadEffective("default", true).discordRichPresence;

test("a new Pier shows on Discord, one that was here before keeps what it saved", () => {
  here(null);
  assert.equal(on(), true);
  here(saved({ discordRichPresence: false }));
  assert.equal(on(), false);
  here(saved({ discordRichPresence: true }));
  assert.equal(on(), true);
  here(JSON.stringify({ hidePosterTitles: true }));
  assert.equal(on(), false);
});

test("a backup doesn't turn it on where it was off, and an off in it counts", async () => {
  here(saved({ discordRichPresence: false }));
  await restoreSettingsBackup({
    [MIRROR_KEY]: saved({ discordRichPresence: true, hidePosterTitles: true }, MIRROR_KEY),
  });
  assert.equal(on(), false);
  assert.equal(loadEffective("default", true).hidePosterTitles, true);
  here(saved({ discordRichPresence: true }));
  await restoreSettingsBackup({
    [MIRROR_KEY]: saved({ discordRichPresence: false }, MIRROR_KEY),
  });
  assert.equal(on(), false);
});

test("no device tells another to show on Discord", () => {
  assert.deepEqual(
    SHARED_SETTINGS.filter((name) => name.startsWith("discord")),
    [],
  );
});

function presence(over: { child?: boolean; hint?: object; meta?: object; manga?: object } = {}) {
  const sent: Record<string, any> = {};
  const keep = (name: string) => (value: unknown) => {
    sent[name] = value;
  };
  const settings = { ...DEFAULT, discordRichPresence: true };
  const h = hookHarness("src/lib/discord/use-discord-presence.ts", "useDiscordPresence", {
    "@/lib/features/install": { useInstallFeatures: () => ({ music: false }) },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/lib/view": { useView: () => ({ topKind: over.meta ? "meta" : "home", meta: over.meta }) },
    "@/lib/together/provider": { useTogether: () => ({ snapshot: { participants: [] }, clientId: "a" }) },
    "@/lib/together/invite": {},
    "@/lib/together/simple/code": {},
    "@/lib/providers/streaming": { SERVICES: {} },
    "@/lib/providers/wikidata": {},
    "@/lib/anime-awards": {},
    "@/lib/providers/tmdb/tmdb-people": {},
    "@/lib/manga-reading-state": {
      subscribeMangaReading: () => () => {},
      getMangaReading: () => over.manga ?? null,
    },
    "@/lib/music/presence": {},
    "./presence": {
      configureDiscord: keep("config"),
      setBrowsePresence: keep("browse"),
      setPartyPresence: keep("party"),
      setReadingPresence: keep("reading"),
    },
    "./activity-hint": { useActivityHint: () => over.hint ?? null },
    "@/lib/config/endpoints": { HARBOR_API_BASE: "", HARBOR_RELAY_BASE: "" },
    "@/lib/child-open": { useChildOpen: () => over.child === true },
    "@/lib/addons-store/adult-filter": adult,
    "@/lib/streams/for-adults": forAdults,
    "@/lib/manga/directory": {
      soundsAdult: (title: string) => /\b(hentai|r-?18|smut)\b/i.test(title),
    },
  });
  (h as any).render();
  return sent;
}

test("a child's profile is never shown", () => {
  assert.equal(presence().config.enabled, true);
  assert.equal(presence({ child: true }).config.enabled, false);
});

test("looking at something for adults only says that Pier is open", () => {
  const plain = { details: "Browsing Pier" };
  const film = { id: "tt1", type: "movie", name: "Example" };
  assert.equal(presence({ meta: film }).browse.details, "Browsing Example");
  assert.deepEqual(presence({ meta: { ...film, adult: true } }).browse, plain);
  assert.deepEqual(presence({ meta: { ...film, genres: ["Hentai"] } }).browse, plain);
  const addonOrigin = { id: "x", name: "Porn catalog" };
  assert.deepEqual(presence({ meta: { ...film, addonOrigin } }).browse, plain);
  assert.deepEqual(presence({ hint: { details: "Browsing Hentai" } }).browse, plain);
  assert.equal(presence({ manga: { title: "Example R-18" } }).reading, null);
  assert.equal(presence({ manga: { title: "Example" } }).reading.title, "Example");
});
