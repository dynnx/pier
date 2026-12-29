import type { ReactNode } from "react";
import "./picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider, useSettings } = await import("../../src/lib/settings.tsx");
const { ProfilesProvider, useProfiles } = await import("../../src/lib/profiles.tsx");
const { PROFILES_KEY, SHARED_KEY } = await import("../../src/lib/settings/profile-store.ts");
const { saveNuvioState } = await import("../../src/lib/nuvio/nuvio-client.ts");
const { nuvioKidKey } = await import("../../src/lib/kid-lock.ts");
export const act = React.act;

/** Nobody is asked. A test that wants an answer puts its own in place. */
globalThis.fetch = window.fetch = async () => Response.json({ error: "not here" }, { status: 404 });

export let now: ReturnType<typeof useProfiles>;
export let chosen: ReturnType<typeof useSettings>;
function Page({ children }: { children: ReactNode }) {
  now = useProfiles();
  chosen = useSettings();
  return <>{children}</>;
}

/** Alex, a grown-up whose profile is open, and Sam, a child. Kept by Pier itself or by Nuvio. */
export function twoPeople(kept: "Pier" | "Nuvio", settings: object = {}): void {
  localStorage.clear();
  const provider = kept === "Nuvio" ? "nuvio" : "stremio";
  localStorage.setItem(
    SHARED_KEY,
    JSON.stringify({ accountProvider: provider, profilePromptInterval: "never", ...settings }),
  );
  const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
  if (kept === "Nuvio") {
    localStorage.setItem(nuvioKidKey(2), JSON.stringify(kid));
    const place = (profile_index: number, name: string, is_kids = false) => ({
      id: "",
      user_id: "",
      profile_index,
      name,
      is_kids,
    });
    saveNuvioState({
      session: null,
      profiles: [place(1, "Alex"), place(2, "Sam", true)],
      activeProfileIndex: 1,
      lastSyncedAt: null,
    });
    return;
  }
  const both = { avatar: null, color: "#7dd3fc", shareStremioWith: null, passwordHash: null };
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({
      profiles: [
        { ...both, id: "alex", name: "Alex", createdAt: 1, isPrimary: true, kid: null },
        { ...both, id: "sam", name: "Sam", createdAt: 2, isPrimary: false, kid },
      ],
      activeId: "alex",
    }),
  );
}

export async function mount(children: ReactNode): Promise<() => Promise<void>> {
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <Page>{children}</Page>
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  return () => act(async () => root.unmount());
}

export const wait = (ms = 20) => act(() => new Promise((done) => setTimeout(done, ms)));

export async function open(who: "Alex" | "Sam"): Promise<void> {
  const id = now.profiles.find((one) => one.name === who)!.id;
  await act(async () => void now.selectProfile(id, { unlocked: true, parent: true }));
  await wait();
}
