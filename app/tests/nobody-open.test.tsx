import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { RemoteHostMount } = await import("../src/lib/remote/host-mount.tsx");
const { RemoteOpenBridge } = await import("../src/lib/remote/remote-open-bridge.tsx");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { buildRemoteSnapshot, dispatchRemoteCommand } = await import("../src/lib/remote/session.ts");

test("a sync that comes in while nobody's profile is open opens none (BUG 553)", async () => {
  twoPeople("Pier");
  const kept = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  localStorage.setItem(PROFILES_KEY, JSON.stringify({ ...kept, activeId: null }));
  const close = await mount(null);
  try {
    assert.equal(now.activeId, null);
    assert.equal(now.pickerOpen, true);
    const replaceWith = readLocalRoster().map((one) =>
      one.name === "Sam" ? { ...one, name: "Sam B" } : one,
    );
    await act(async () => applyRoster({ replaceWith, dropLocalIds: [], syncIdByLocalId: {} }));
    await wait();
    assert.ok(now.profiles.some((one) => one.name === "Sam B"));
    assert.equal(now.activeId, null, "somebody still has to choose");
  } finally {
    await close();
  }
});

for (const name of ["HTMLTextAreaElement", "HTMLInputElement", "HTMLElement"] as const)
  (globalThis as any)[name] ??= window[name];

let view: ReturnType<typeof useView>;
function Look() {
  view = useView();
  return null;
}
const FILM = { metaId: "tt0111161", metaType: "movie", name: "A film" };

test("while Pier asks who is watching, a phone sees no lists and opens nothing (BUG 369)", async () => {
  twoPeople("Pier", { remoteControlEnabled: true });
  const close = await mount(
    <AuthProvider>
      <TraktProvider>
        <SimklProvider>
          <AnilistProvider>
            <MalProvider>
              <TogetherProvider>
                <ViewProvider>
                  <Look />
                  <MediaFavoritesProvider>
                    <RemoteHostMount />
                  </MediaFavoritesProvider>
                  <RemoteOpenBridge />
                </ViewProvider>
              </TogetherProvider>
            </MalProvider>
          </AnilistProvider>
        </SimklProvider>
      </TraktProvider>
    </AuthProvider>,
  );
  try {
    await wait();
    assert.ok(buildRemoteSnapshot().library, "somebody is here");
    await act(async () => now.openPicker());
    assert.equal(buildRemoteSnapshot().library, undefined);
    for (const action of ["openMeta", "playMeta"] as const)
      await assert.rejects(dispatchRemoteCommand({ action, ...FILM }), /Choose a profile/);
    await act(
      async () =>
        void window.dispatchEvent(
          new CustomEvent("harbor:remote-open", { detail: { action: "openMeta", ...FILM } }),
        ),
    );
    assert.ok(!view.meta, "nor by another way in");
    await dispatchRemoteCommand({ action: "nav", key: "down" });

    await open("Alex");
    await act(async () => now.closePicker());
    assert.ok(buildRemoteSnapshot().library);
    await act(async () => dispatchRemoteCommand({ action: "openMeta", ...FILM }));
    assert.equal(view.meta?.id, FILM.metaId);
  } finally {
    await close();
  }
});
