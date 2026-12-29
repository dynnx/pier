// An anime picked in setup has to show up afterwards: on Home and on the Anime page.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
  asked.push(url);
  if (/\/anime\?q=Attack on Titan/.test(url)) return Response.json({ data: [{ mal_id: 16498 }] });
  if (/\/anime\/16498\/recommendations/.test(url))
    return Response.json({
      data: [1, 2, 3].map((n) => ({
        votes: 9 - n,
        entry: {
          mal_id: 100 + n,
          title: ["Kabaneri", "Claymore", "Parasyte"][n - 1],
          images: { jpg: { large_image_url: "https://images.invalid/a.jpg" } },
        },
      })),
    });
  if (/\/meta\/series\/tt2560140\.json/.test(url))
    return Response.json({
      meta: { id: "tt2560140", type: "series", name: "Attack on Titan", genres: ["Animation"] },
    });
  if (/\/catalog\/series\/top\/genre=Animation/.test(url))
    return Response.json({
      metas: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
        id: `tt900${n}`,
        type: "series",
        name: `Drawn ${n}`,
        poster: "https://images.invalid/p.jpg",
      })),
    });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const { createElement } = await import("react");
const { KNOWN_TITLES } = await import("../src/lib/first-run/taste-titles.ts");
const { voteTaste } = await import("../src/lib/first-run/taste-votes.ts");
const { useLovedRow } = await import("../src/views/home/hooks/use-first-run-rows.ts");
const { useWatchHistoryRecommendations } = await import("../src/lib/use-watch-history-recs.ts");
const { getVoteEntries } = await import("../src/lib/feed/preferences.ts");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");

const NONE: never[] = [];
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 200 && !ready(); i++)
    await act(() => new Promise((done) => setTimeout(done, 25)));
};

test("an anime picked in setup fills Home's row and the Anime page's", async () => {
  let home: string[] = [];
  let anime: string[] = [];
  function Page() {
    home = (useLovedRow(NONE, { listed: true })[0]?.metas ?? []).map((m) => m.name);
    anime = useWatchHistoryRecommendations(NONE).map((m) => m.name);
    return null;
  }
  const { unmount } = await renderElement(
    createElement(ProfilesProvider, null, createElement(SettingsProvider, null, createElement(Page))),
    {},
  );
  assert.deepEqual([home, anime], [[], []], "nothing before");
  const pick = KNOWN_TITLES.find((m) => m.name === "Attack on Titan")!;
  assert.match(pick.id, /^tt\d+$/, "an id every catalog knows");
  await act(() => void voteTaste([pick], []));
  await until(() => home.length > 0 && anime.length > 0);
  assert.ok(home.includes("Drawn 1"), `Home: ${home} ${asked}`);
  assert.deepEqual([...anime].sort(), ["Claymore", "Kabaneri", "Parasyte"]);
  await unmount();
});

test("that it is an anime is still known after a restart", () => {
  assert.equal(getVoteEntries()[0].anime, true);
  const kept = Object.keys(localStorage).some((key) =>
    /"anime":\s*true/.test(localStorage.getItem(key) ?? ""),
  );
  assert.ok(kept);
});
