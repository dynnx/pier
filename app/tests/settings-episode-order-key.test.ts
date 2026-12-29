// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
  },
});

test("TheTVDB as the episode source is asked, whoever wants the list", async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    asked.push(String(input instanceof Request ? input.url : input));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  kept.set(
    "harbor.settings",
    JSON.stringify({
      addonOnlyMetadata: true,
      metadataSources: { episodes: ["tvdb"] },
      tvdbSeasonType: "official",
    }),
  );
  const { setSecret } = await import("../src/lib/secret-store.ts");
  const { settingsSecretsKey } = await import("../src/lib/settings/secret-fields.ts");
  const { readActiveSource } = await import("../src/lib/settings/profile-store.ts");
  const { profileId, linked } = readActiveSource();
  setSecret(settingsSecretsKey(profileId, linked), JSON.stringify({ tvdbKey: "made-up-key" }));

  const { fetchEpisodeList } = await import("../src/lib/series-episodes.ts");
  await fetchEpisodeList({ id: "tt9000011", type: "series", name: "Paper Boats" }, { tmdbKey: "" });
  assert.ok(
    asked.some((url) => /thetvdb/i.test(url)),
    `asked ${asked.join(", ") || "nobody"}`,
  );
});
