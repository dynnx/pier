import assert from "node:assert/strict";
import type { ReactNode } from "react";
import { registerHooks } from "node:module";
import "./picker-dom.tsx";

// The editor can make moving pictures; that package only loads in Vite, and nothing here uses it.
registerHooks({
  resolve: (name, context, next) =>
    name === "gifenc"
      ? {
          url: "data:text/javascript,export const GIFEncoder=0,quantize=0,applyPalette=0",
          shortCircuit: true,
        }
      : next(name, context),
  // Icons of the settings are looked up by Vite; none are drawn here.
  load: (url, context, next) => {
    const file = next(url, context);
    if (!url.endsWith("/set-icon.tsx")) return file;
    return {
      ...file,
      source: String(file.source).replaceAll("import.meta.glob", "((..._) => ({}))"),
    };
  },
});

globalThis.sessionStorage ??= window.sessionStorage;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../../src/lib/settings.tsx");
const { ProfilesProvider, useProfiles } = await import("../../src/lib/profiles.tsx");
const { PROFILES_KEY, SHARED_KEY } = await import("../../src/lib/settings/profile-store.ts");
const { TraktProvider } = await import("../../src/lib/trakt/provider.tsx");
const { AnilistProvider } = await import("../../src/lib/anilist/provider.tsx");
const { SimklProvider } = await import("../../src/lib/simkl/provider.tsx");
const { ProfilePickerModal } = await import("../../src/components/profile-picker/picker-modal.tsx");
export const act = React.act;

export let now: ReturnType<typeof useProfiles>;
function Page() {
  now = useProfiles();
  return <ProfilePickerModal />;
}

type Person = { id: string; name: string } & Record<string, unknown>;

/** Opens Pier with these profiles, the first one being the main one, and the list in front. */
export async function start(
  people: Person[],
  activeId: string,
  settings: object = {},
  beside?: ReactNode,
) {
  localStorage.clear();
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({
      profiles: people.map((one, i) => ({
        avatar: null,
        color: "#7dd3fc",
        shareStremioWith: null,
        createdAt: i + 1,
        isPrimary: i === 0,
        kid: null,
        passwordHash: null,
        ...one,
      })),
      activeId,
    }),
  );
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "stremio", ...settings }));
  return again(beside);
}

/** The same once more on what is stored, as a restart does. */
export async function again(beside?: ReactNode) {
  sessionStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <TraktProvider>
            <AnilistProvider>
              <SimklProvider>
                <Page />
                {beside}
              </SimklProvider>
            </AnilistProvider>
          </TraktProvider>
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  await act(async () => now.openPicker());
  return () => act(async () => root.unmount());
}

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
export const button = (name: string) =>
  buttons().find((one) => (one.getAttribute("aria-label") ?? one.textContent?.trim()) === name);
export const click = (name: string) =>
  act(async () => {
    const found = button(name);
    assert.ok(found, `there is "${name}"`);
    found.click();
    await new Promise((done) => setTimeout(done, 20));
  });
export const fill = (input: HTMLInputElement | null, value: string) =>
  act(async () => {
    assert.ok(input);
    const own = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype as object,
      "value",
    )!;
    own.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 60));
  });
export const parentPin = () =>
  document.querySelector<HTMLInputElement>('[aria-label="Parent PIN"]');
export const asksFor = (name: string) => document.body.textContent?.includes(`Enter ${name}'s PIN`);
export const pinField = () =>
  document.querySelector<HTMLInputElement>("[data-profile-picker] input");
