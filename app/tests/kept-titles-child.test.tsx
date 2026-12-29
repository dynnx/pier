// What a grown-up has open is not in the menu once the profile is a child's.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Meta } from "../src/lib/cinemeta.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { TitleSources } = await import("../src/views/detail/anime-source/title-sources.tsx");
const { useNewAnimePage } = await import("../src/lib/anime-source.ts");
// The providers keep their clocks running.


const { RailTitles } = await import("../src/chrome/studio/rail-titles.tsx");
const { StudioTitleShell } = await import("../src/views/detail/studio/title-panel.tsx");
const { DvrProvider } = await import("../src/lib/dvr/provider.tsx");
const { useActiveKid } = await import("../src/lib/profiles.tsx");
const { clearTitleTabs, titleTabsState } = await import("../src/views/detail/studio/title-panel-store.ts");
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const meta = { id: "tt9", type: "movie", name: "Grown-up Film" } as never as Meta;
let view: ReturnType<typeof useView>;
/** As App: the menu is there for a child too; the title's own page is another one then. */
function Screen() {
  view = useView();
  const kid = useActiveKid();
  return <>
    <RailTitles />
    {view.meta && !kid && <StudioTitleShell meta={view.meta} active><i /></StudioTitleShell>}
  </>;
}
const start = async () => {
  clearTitleTabs();
  twoPeople("Pier");
  const close = await mount(<AuthProvider><TogetherProvider><ViewProvider><SettingsProfileBridge /><DvrProvider><Screen /></DvrProvider></ViewProvider></TogetherProvider></AuthProvider>);
  await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
  await open("Robin" as never);
  await wait();
  return close;
};
const names = () => [...document.querySelectorAll("[data-rail-titles] [aria-label]")].map((e) => e.getAttribute("aria-label"));
test("a child's profile is opened: only its own titles", async () => {
  const close = await start();
  await act(async () => view.openMeta(meta));
  await act(async () => view.goBack());
  await wait(50);
  await open("Sam");
  assert.deepEqual(names(), []);
  await close();
});
test("made a child's: the titles of the grown-up are not in the child's menu", async () => {
  const close = await start();
  await act(async () => view.openMeta(meta));
  await act(async () => view.goBack());
  await wait(50);
  assert.ok(names().includes("Grown-up Film"), "kept for the grown-up");
  await act(async () => now.updateProfile(now.activeProfile!.id, { kid: KID } as never));
  await wait(50);
  assert.ok(now.activeProfile?.kid);
  assert.deepEqual(names(), []);
  await close();
});
after(() => setTimeout(() => process.exit(), 100));
