import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BP_FIX,
  bpByLanguage,
  bpKindReason,
  bpOfKind,
} from "../src/views/big-picture/bp-stream-kind.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { bpSettingsControls } from "../src/views/big-picture/bp-settings-catalog.ts";
import { movePlaysFrom, playsFromOrder, switchPlaysFrom } from "../src/lib/source-kinds-setting.ts";
import type { ScoredStream } from "../src/lib/streams/types.ts";

const stream = (more: Partial<ScoredStream>) =>
  ({ addonId: "made-up", addonName: "Made up", audioLanguages: [], ...more }) as ScoredStream;
const torrent = stream({ infoHash: "a".repeat(40), name: "1080p", audioLanguages: ["English"] });
const debrid = stream({
  url: "https://files.example/x.mkv",
  name: "[RD+] 4K",
  audioLanguages: ["German"],
});
const site = stream({ url: "https://site.example/hls/master.m3u8", name: "Server 1" });
const all = [torrent, debrid, site];

test("online has only what a website streams, a torrent behind a debrid link stays a torrent", () => {
  assert.deepEqual(bpOfKind(all, "online"), [site]);
  assert.deepEqual(bpOfKind(all, "torrents"), [torrent, debrid]);
  assert.deepEqual(bpOfKind(all, "local"), []);
  assert.equal(bpOfKind(all, "all"), all);
});

test("one that doesn't say where it is from is never under Online, unless there is nothing else", () => {
  const plain = stream({ url: "https://files.example/film.mkv", name: "1080p", size: 9e9 });
  assert.deepEqual(bpOfKind([plain, site], "torrents"), [plain]);
  assert.deepEqual(bpOfKind([plain, site], "online", ["torrents"]), [site]);
  assert.deepEqual(bpOfKind([plain, site], "all", ["torrents"]), [plain, site]);
  const only = ["torrents", "local"];
  assert.deepEqual(bpOfKind([debrid, torrent, plain, site], "online", only), [plain, site]);
  assert.deepEqual(bpOfKind([plain, site], "online"), [site], "asked again with torrents on");
});

test("what is in another language stands last, nothing is left out", () => {
  const wish = { mine: ["English"], original: "en" };
  const { list, foreignAt } = bpByLanguage([debrid, torrent, site], wish);
  assert.equal(list.length, 3);
  assert.equal(list[foreignAt], debrid);
  assert.equal(foreignAt, 2);
  assert.equal(bpByLanguage(all, null).foreignAt, -1);
  assert.equal(bpByLanguage(all, { mine: [] }).foreignAt, -1);
});

const ask = (more: object) =>
  bpKindReason({
    kind: "online",
    film: true,
    settings: DEFAULT,
    debrids: 1,
    online: true,
    providers: 2,
    done: true,
    found: [torrent],
    ...more,
  });

test("an empty kind says why, and what to press", () => {
  assert.deepEqual(ask({}), {
    words: "None of your providers streams this film online.",
    fix: "providers",
  });
  assert.equal(ask({ found: all }), null);
  assert.equal(ask({ done: false }), null);
  assert.equal(
    ask({
      kind: "torrents",
      debrids: 0,
      found: [],
      settings: { ...DEFAULT, torrentsDisabled: true },
    })?.fix,
    "torrents",
  );
  assert.ok(ask({ kind: "local" })?.words);
});

test("what is found is counted by the kinds that are switched on", () => {
  // It doesn't say where it is from: a torrent, unless those are switched off.
  const plain = stream({ url: "https://files.example/film.mkv", name: "1080p", size: 9e9 });
  const nothing = "None of your providers streams this film online.";
  const off = (kinds: string[]) => ({ ...DEFAULT, animeSourcesOff: kinds });
  assert.equal(ask({ found: [plain], settings: off([]) })?.words, nothing);
  assert.equal(ask({ found: [plain], settings: off(["torrents"]) })?.words, nothing);
  assert.equal(ask({ kind: "all", found: [plain], settings: off(["torrents"]) }), null);
  assert.equal(ask({ found: [plain, torrent], settings: off(["torrents", "local"]) }), null);
  assert.equal(ask({ found: [torrent, debrid], settings: off(["torrents"]) })?.words, nothing);
});

test("each way out leads to a row that is there", () => {
  for (const [fix, { to }] of Object.entries(BP_FIX)) {
    if (to === "addons") continue;
    const patch = fix === "never" ? { neverWithoutDebrid: true } : {};
    const rows = bpSettingsControls(to.cat, { ...DEFAULT, ...patch }, (k) => k, 0, true, true);
    assert.ok(
      rows.some((r) => (r.kind === "push" ? r.pane : r.id) === to.row),
      `${fix}: ${to.row}`,
    );
  }
});

test("the last kind stays on, and torrents come back everywhere with their switch", () => {
  const one = { ...DEFAULT, animeSourcesOff: ["local", "torrents"] as const } as typeof DEFAULT;
  assert.equal(switchPlaysFrom(one, "online", false), null);
  const none = { ...one, torrentsDisabled: true };
  assert.equal(switchPlaysFrom(none, "torrents", true)?.torrentsDisabled, false);
  const start = { ...DEFAULT, animeSourceStart: "online" as const };
  assert.equal(switchPlaysFrom(start, "online", false)?.animeSourceStart, "all");
});

test("an order kept by another version is made whole and keeps its places", () => {
  const old = { ...DEFAULT, animeSourceOrder: ["online", "vhs"] } as unknown as typeof DEFAULT;
  assert.deepEqual(playsFromOrder(old).order, ["online", "local", "torrents"]);
  assert.deepEqual(movePlaysFrom(old, "online", -1), {});
  assert.deepEqual(movePlaysFrom(old, "online", 1), {
    animeSourceOrder: ["local", "online", "torrents"],
  });
});

test("the TV has both pages in Settings", () => {
  const panes = (cat: "playback" | "language") =>
    bpSettingsControls(cat, DEFAULT, (k) => k, 0, true, true).map((c) =>
      c.kind === "push" ? c.pane : c.id,
    );
  assert.ok(panes("playback").includes("sources"));
  assert.ok(panes("language").includes("languages"));
});

test("a language chosen for a title comes first, before what names no language", () => {
  const silent = stream({ url: "https://files.example/y.mkv", name: "1080p" });
  const wish = { mine: ["English"], original: "en", only: "German" };
  const { list, foreignAt } = bpByLanguage([silent, torrent, debrid], wish);
  assert.deepEqual(list, [debrid, silent, torrent]);
  assert.equal(foreignAt, 2, "the other languages stand under their own heading");
});
