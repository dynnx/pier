// BUG 493: a phone paired with a profile that was deleted later was told for ever that another
// profile is open. BUG 494: signing in to GitHub again as the same person started no sync.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

const { SyncHost, useSharedLinkSync } =
  await import("../src/views/big-picture/phone/sync-host.tsx");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { MangaFavoritesProvider } = await import("../src/lib/manga-favorites.tsx");
const { sendToGitHubWith } = await import("../src/lib/cloud/send.ts");
const { holdRoster, releaseRoster } = await import("../src/lib/restored-roster.ts");
const { cloudState, signedIn } = await import("../src/lib/cloud/session.ts");

let sync: LinkSync | null = null;
function Look() {
  sync = useSharedLinkSync();
  return null;
}
const asked: string[] = [];
sendToGitHubWith(async (_url, init) => {
  asked.push(new Headers(init?.headers).get("authorization") ?? "");
  return Response.json({ message: "Bad credentials" }, { status: 401 });
});
const me = { login: "made-up", name: null, picture: null };
const start = () =>
  mount(
    <FavoritesProvider>
      <MangaFavoritesProvider>
        <SyncHost />
        <Look />
      </MangaFavoritesProvider>
    </FavoritesProvider>,
  );

test("a phone of a deleted profile is asked to pair again", async () => {
  twoPeople("Pier");
  signedIn(me, "first");
  const close = await start();
  try {
    await open("Alex");
    await wait(1500);
    const given = (profile: string) =>
      sync!.answer({}, { id: "phone", name: "Phone", tokenHash: "", pairedAt: 1, profile });
    const { status, body } = given("deleted");
    assert.equal(status, 401);
    // Nothing of the person who is open now.
    assert.ok(!("items" in (body as object)));
    assert.equal(given("sam").status, 409);
    assert.equal(given("nuvio-2").status, 409);
    assert.notEqual(given("alex").status, 401);
    assert.notEqual(given("alex").status, 409);
    // BUG 733: what it sends isn't kept while the page of a restore stands, so it asks again later.
    holdRoster();
    assert.equal(given("alex").status, 503);
    releaseRoster();
    assert.notEqual(given("alex").status, 503);
  } finally {
    await close();
  }
});

test("the same person signing in to GitHub again starts a sync", async () => {
  twoPeople("Pier");
  signedIn(me, "old");
  const close = await start();
  try {
    await open("Alex");
    await wait(4000);
    assert.equal(cloudState().trouble, "signin");
    asked.length = 0;
    await act(async () => signedIn(me, "new"));
    await wait(4000);
    assert.ok(asked.length > 0);
    assert.ok(asked.every((one) => one.endsWith(" new")));
  } finally {
    await close();
  }
});
