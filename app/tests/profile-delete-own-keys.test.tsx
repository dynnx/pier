import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople } from "./helpers/two-people.tsx";

const WHAT = {
  "Letterboxd sign-in (BUG 413)": "harbor.letterboxd.session.v1",
  "year in review (BUG 373)": "harbor.year-in-review.v1",
  "shows waiting for Trakt": "harbor.trakt.pendingshows.v1",
  "films waiting for Trakt": "harbor.trakt.pendingstops.v1",
  "whose films wait for Trakt": "harbor.trakt.pendingstops.owner.v1",
};
const KEEPERS = [
  ["Pier", "alex", "sam"],
  ["Nuvio", "nuvio-1", "nuvio-2"],
] as const;

for (const [what, key] of Object.entries(WHAT))
  // What waits for Trakt is kept by Pier's own profiles only.
  for (const [keeper, alex, sam] of key.includes("trakt") ? KEEPERS.slice(0, 1) : KEEPERS)
    test(`a deleted profile leaves no ${what} of its own, ${keeper}`, async () => {
      const kept = () => Object.keys(localStorage).filter((one) => one.startsWith(key));
      twoPeople(keeper);
      const others = [key, `${key}.${alex}`, `${key}.${sam}2`];
      for (const one of [...others, `${key}.${sam}`]) localStorage.setItem(one, '{"made":"up"}');
      const close = await mount(null);
      try {
        assert.equal(kept().length, 4);
        await act(async () => now.deleteProfile(sam));
        assert.deepEqual(kept().sort(), others.sort());
      } finally {
        await close();
      }
    });
