// On the TV: the short recap on a show's page after a long time away.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, chosen, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const DAY = 86_400_000;
type Episode = Record<string, unknown> & { season: number; episode: number };
/** What the stand-ins below answer. Everything else in these tests is the app's own code. */
const outside = {
  key: null as string | null,
  simkl: null as Map<string, Set<string>> | null,
  entries: [] as Array<{ id: string; episodes: Episode[] }>,
  account: async (): Promise<unknown> => null,
};
Object.assign(globalThis, { recapOutside: outside });

const off = (name: string) => `export const ${name} = () => ({ isConnected: false });`;
const instead: Record<string, string> = {
  "@/lib/auth": `export * from "@/lib/auth";
    export const useAuth = () => ({ authKey: recapOutside.key });`,
  "@/lib/trakt/provider": off("useTrakt"),
  "@/lib/publicmetadb/provider": off("usePublicMetaDb"),
  "@/lib/anilist/provider": off("useAnilist"),
  "@/lib/mal/provider": off("useMal"),
  "@/lib/simkl/provider": `export const useSimkl = () => ({ isConnected: !!recapOutside.simkl });`,
  "@/lib/simkl/list-status": `export * from "@/lib/simkl/list-status";
    export const loadSimklWatchedMap = async () => recapOutside.simkl;`,
  "@/lib/providers/anime-mapping": `export * from "@/lib/providers/anime-mapping";
    export const kitsuToMal = async () => null;`,
  "@/lib/recap/load": `export * from "@/lib/recap/load";
    export const loadRecap = async () => recapOutside.entries;`,
  "@/lib/stremio": `export * from "@/lib/stremio";
    export const libraryGetOne = () => recapOutside.account();`,
};
registerHooks({
  resolve: (what, context, next) =>
    what in instead && !context.parentURL?.startsWith("data:")
      ? {
          url: `data:text/javascript,${encodeURIComponent(instead[what])}`,
          format: "module",
          shortCircuit: true,
        }
      : next(what, context),
});
const { BpRecapDialog, BpRecapRow } =
  await import("../src/views/big-picture/detail/bp-recap-row.tsx");
const { bpSettingsControls } = await import("../src/views/big-picture/bp-settings-catalog.ts");
const { runBpBack } = await import("../src/views/big-picture/bp-back.ts");
const { setManualWatchedMany, resetManualWatchedCache } =
  await import("../src/lib/manual-watched.ts");
const { useState } = await import("react");

const episodes = (n: number, more: (e: number) => object = () => ({})): Episode[] =>
  Array.from({ length: n }, (_, i) => ({
    season: 1,
    episode: i + 1,
    name: `Name ${i + 1}`,
    overview: `Story of ${i + 1}.`,
    ...more(i + 1),
  }));

/** Ticked on this device, that many days ago. */
function tick(id: string, list: number[], daysAgo: number) {
  const now = Date.now;
  Date.now = () => now() - daysAgo * DAY;
  try {
    setManualWatchedMany(
      id,
      list.map((episode) => ({ season: 1, episode })),
      true,
    );
  } finally {
    Date.now = now;
  }
}

type Told = Parameters<typeof BpRecapDialog>[0]["recap"];
const words = (what: string) => document.querySelector(what)?.textContent ?? null;

async function page(id: string) {
  function Page() {
    const [told, setTold] = useState<Told | null>(null);
    return (
      <div data-bp-root>
        <BpRecapRow
          meta={{ id, type: "series", name: "A show" }}
          name="A show"
          entryId={id}
          imdbId={null}
          goingSeason={1}
          goingEpisode={4}
          accountSeenAt={0}
          onOpen={setTold}
        />
        {told && <BpRecapDialog id={id} name="A show" recap={told} onClose={() => setTold(null)} />}
      </div>
    );
  }
  const close = await mount(<Page />);
  await act(() => new Promise((done) => setTimeout(done, 700)));
  await wait();
  return close;
}

test("after a long time away a show offers what was seen, never what comes next", async () => {
  twoPeople("Pier");
  resetManualWatchedCache();
  outside.entries = [{ id: "tt900", episodes: episodes(8) }];
  tick("tt900", [1, 2, 3], 90);
  const close = await page("tt900");
  try {
    assert.match(words("[data-bp-recap]") ?? "", /^Catch me upUp to S1 E3 · /);
    await act(async () => document.querySelector<HTMLElement>("[data-bp-recap] button")!.click());
    const told = words('[role="dialog"]') ?? "";
    assert.match(told, /Story of 3\./);
    assert.doesNotMatch(told, /Story of 4\./);
    for (const part of document.querySelectorAll('[role="dialog"] [role="listitem"]'))
      assert.ok(part.hasAttribute("data-bp-focusable"), "the remote can scroll through every part");
    await act(async () => void runBpBack());
    assert.equal(words('[role="dialog"]'), null, "Back closes the window");
    assert.ok(words("[data-bp-recap]"), "and leaves the page");
    await act(async () => chosen.update({ recapOffers: false }));
    await wait();
    assert.equal(words("[data-bp-recap]"), null);
  } finally {
    await close();
  }
});

test("no line for a show watched last week", async () => {
  twoPeople("Pier");
  resetManualWatchedCache();
  outside.entries = [{ id: "tt901", episodes: episodes(8) }];
  tick("tt901", [1, 2, 3], 3);
  const close = await page("tt901");
  try {
    assert.equal(words("[data-bp-recap]"), null);
  } finally {
    await close();
  }
});

test("its switch is in Settings on the TV", async () => {
  const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
  const rows = bpSettingsControls("playback", DEFAULT, (k) => k, 0, true, true);
  const own = rows.find((r) => r.id === "recapOffers");
  assert.equal(own?.label, "Catch me up after a long break");
});
