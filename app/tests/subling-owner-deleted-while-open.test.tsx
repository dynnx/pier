import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import "./_indexeddb-stub.ts";

Object.assign(globalThis, {
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
});
const { ownSubling, sublingOwner } = await import("../src/lib/subling/owner.ts");
const { installSublingHost, setSublingValues, sublingValues } =
  await import("../src/lib/subling/host.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { setActiveNuvioProfile } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
installSublingHost();

for (const where of ["here", "on another device"] as const)
  test(`the next person never gets the words of whoever was deleted ${where} while open`, async (t) => {
    twoPeople("Pier");
    const heard: (string | null)[] = [];
    const hear = () => heard.push(now.activeProfile?.name ?? null);
    window.addEventListener("harbor:active-profile-changed", hear);
    t.after(() => window.removeEventListener("harbor:active-profile-changed", hear));
    const close = await mount(null);
    const all = () => sublingValues(["w:it", "syncConfig"]);
    try {
      await act(async () => now.updateProfile("sam", { kid: null }));
      await open("Alex");
      ownSubling();
      await setSublingValues({
        syncConfig: { token: "made-up", login: "alex" },
        "w:it": { ciao: 1 },
      });
      assert.match(JSON.stringify(await all()), /made-up/);
      await act(async () => now.setPrimary("sam"));
      await wait();
      heard.length = 0;
      if (where === "here") await act(async () => now.deleteProfile("alex"));
      else
        await act(
          async () =>
            void applyRoster({
              replaceWith: readLocalRoster().filter((one) => one.id !== "alex"),
              dropLocalIds: ["alex"],
              syncIdByLocalId: {},
            }),
        );
      await wait(50);
      assert.equal(now.activeProfile?.name, "Sam");
      assert.doesNotMatch(JSON.stringify(await all()), /made-up|ciao/);
      assert.equal(heard.length, 1, "everything that follows the open profile is told once");
    } finally {
      await close();
    }
  });

for (const gone of [true, false])
  test(`a Nuvio account after who joined was ${gone ? "deleted" : "kept"}`, async () => {
    twoPeople("Pier");
    const close = await mount(null);
    const all = async () => JSON.stringify(await sublingValues(["w:it", "syncConfig"]));
    const goOn = async (provider: string) => {
      localStorage.setItem("harbor.account-provider", provider);
      const detail = { skipPicker: true };
      await act(
        async () =>
          void window.dispatchEvent(new CustomEvent("harbor:account-provider-changed", { detail })),
      );
      await wait(250);
    };
    try {
      await act(async () => now.updateProfile("sam", { kid: null }));
      await open("Alex");
      ownSubling();
      await setSublingValues({
        syncConfig: { token: "made-up", login: "alex" },
        "w:it": { ciao: 1 },
      });
      await open("Sam");
      await act(async () => now.setPrimary("sam"));
      if (gone) await act(async () => now.deleteProfile("alex"));
      await wait(50);
      const profiles = ["Sam", "Kim"].map((name, i) => ({
        id: "",
        user_id: "",
        profile_index: i + 1,
        name,
        is_kids: false,
      }));
      saveNuvioState({
        session: null,
        profiles,
        activeProfileIndex: 1,
        lastSyncedAt: null,
      } as never);
      await goOn("nuvio");
      const first = await all();
      await act(async () => void setActiveNuvioProfile(2, { unlocked: true, parent: true }));
      await wait(100);
      const second = await all();
      assert.doesNotMatch(second, /made-up/);
      assert.equal(sublingOwner(), gone ? "" : "nuvio-1");
      if (gone) assert.doesNotMatch(first + second, /made-up|ciao/);
      else assert.match(first, /made-up/);
    } finally {
      await goOn("stremio");
      await close();
    }
  });
