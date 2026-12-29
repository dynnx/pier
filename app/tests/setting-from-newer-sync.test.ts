// A setting that came after 1060406 was handed to that version, which keeps what it doesn't know.
// Once it is updated the choice has to be there, not the start again.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import * as settingsLines from "../src/lib/cloud/settings-lines";
import { DEFAULT } from "../src/lib/settings/defaults";
import type { Settings } from "../src/lib/settings/types";
import { emptyBook, look, merge, readBook, type SyncLine } from "../src/lib/tv-link/sync";

const { recapLine, settingsLine, SHARED_SETTINGS, voiceLine } = settingsLines;
const KEY = "set|web|recapOffers";
let now = 1_790_000_000_000;

function device({ old = false } = {}) {
  let settings: Settings = { ...DEFAULT };
  let book = emptyBook();
  let isOld = old;
  const update = (patch: Partial<Settings>) => void (settings = { ...settings, ...patch });
  const lines = (): SyncLine[] => {
    const all = settingsLine(() => settings, update);
    if (!isOld) return recapLine ? [all, recapLine(() => settings, update)] : [all];
    const without = (held: Record<string, unknown> | null) => {
      const { [KEY]: _, ...rest } = held ?? {};
      return rest as never;
    };
    return [
      {
        ...all,
        read: () => without(all.read()),
        away: (key) => key === KEY || !!all.away?.(key),
        write: (changes) => all.write(without(changes)),
      },
    ];
  };
  return {
    offers: () => settings.recapOffers,
    update,
    items: () => book.items,
    look: () => look(book, lines(), (now += 1000)),
    upgrade: () => {
      isOld = false;
      book = readBook(JSON.stringify(book));
    },
    take: (from: { items: () => typeof book.items }) =>
      merge(book, lines(), structuredClone(from.items()), (now += 1000)),
  };
}
type Device = ReturnType<typeof device>;
function meet(a: Device, b: Device) {
  a.look();
  b.look();
  b.take(a);
  a.take(b);
}

test("no recap offers, chosen while the other device was still on the version before", () => {
  const here = device();
  const there = device({ old: true });
  meet(here, there);
  here.update({ recapOffers: false });
  meet(here, there);
  there.update({ hdEpisodeImages: !DEFAULT.hdEpisodeImages });
  meet(there, here);
  assert.equal(here.offers(), false, "the older one doesn't undo it");
  there.upgrade();
  meet(there, here);
  assert.equal(there.offers(), false, "it is there after the update");
  assert.equal(here.offers(), false);
  there.update({ recapOffers: true });
  meet(there, here);
  assert.equal(here.offers(), true, "and it goes both ways");
});

test("the list for all settings stays as 1060406 has it", () => {
  assert.ok(!SHARED_SETTINGS.includes("recapOffers"), "a newer setting has a line of its own");
});

test("the voices anime is mainly watched in go to a computer from before and are there after its update", () => {
  const key = "set|web|animeMainVoice";
  type Voice = Settings["animeMainVoice"];
  function one(old = false) {
    let settings: Settings = { ...DEFAULT };
    let book = emptyBook();
    let isOld = old;
    const update = (patch: Partial<Settings>) => void (settings = { ...settings, ...patch });
    const lines = (): SyncLine[] => [
      settingsLine(() => settings, update),
      ...(isOld ? [] : [voiceLine(() => settings, update)]),
    ];
    return {
      voice: () => settings.animeMainVoice,
      pick: (animeMainVoice: Voice) => update({ animeMainVoice }),
      items: () => book.items,
      look: () => look(book, lines(), (now += 1000)),
      upgrade: () => void ((isOld = false), (book = readBook(JSON.stringify(book)))),
      take: (items: typeof book.items) => merge(book, lines(), structuredClone(items), (now += 1000)),
    };
  }
  const here = one();
  const there = one(true);
  const share = () => {
    here.look();
    there.look();
    there.take(here.items());
    here.take(there.items());
  };
  share();
  assert.equal(here.items()[key], undefined, "nobody chose yet: nothing is told");
  here.pick("dub");
  share();
  share();
  assert.equal(here.voice(), "dub", "the older one doesn't undo it");
  // The word itself, as MainVoice.swift on the iPhone and Apple TV has it.
  assert.equal(here.items()[key]?.v, "dub");
  there.upgrade();
  share();
  assert.equal(there.voice(), "dub");
  there.pick("none");
  share();
  assert.equal(here.voice(), "none", "and back to no preference");
  here.pick("sub");
  share();
  const strange = structuredClone(here.items());
  strange[key] = { ...strange[key], v: "both", at: now + 5000 } as (typeof strange)[string];
  there.take(strange);
  assert.equal(there.voice(), "sub", "a word of a newer Pier changes nothing");
  assert.ok(!SHARED_SETTINGS.includes("animeMainVoice"));
});
