import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useActiveKid, useProfiles } = await import("../src/lib/profiles.tsx");
const { deleteNuvioProfile, pullNuvioProfiles, setActiveNuvioProfile } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const act = React.act;

let now: ReturnType<typeof useProfiles>;
let kid: ReturnType<typeof useActiveKid>;
function Page() {
  now = useProfiles();
  kid = useActiveKid();
  return null;
}

for (const where of ["here", "elsewhere"])
  for (const child of [true, false])
    test(`${child ? "a child by Pier's own setting" : "a grown-up"} on Nuvio, deleted ${where} while open: ${child ? "the list of people opens" : "no question"} (BUG 528)`, async (t) => {
      localStorage.clear();
      localStorage.setItem("harbor.account-provider", "nuvio");
      const profiles = [
        { profile_index: 1, name: "Alex" },
        { profile_index: 2, name: "Sam", is_kids: false },
      ];
      saveNuvioState({
        session:
          where === "here"
            ? null
            : { access_token: "t", refresh_token: "", expires_at: 9e9, user: { id: "u" } },
        profiles,
        activeProfileIndex: 1,
        lastSyncedAt: null,
      } as never);
      // As the profile editor saves it.
      if (child)
        localStorage.setItem(
          "harbor.nuvio.kid.2",
          JSON.stringify({ age: 7, curfewMinutes: null, parentPinHash: null }),
        );
      t.mock.method(globalThis, "fetch", async () => Response.json([profiles[0]]));
      const root = createRoot(document.getElementById("root")!);
      await act(async () =>
        root.render(
          <ProfilesProvider>
            <Page />
          </ProfilesProvider>,
        ),
      );
      try {
        await act(async () => void setActiveNuvioProfile(1, { unlocked: true }));
        await act(async () => void now.selectProfile("nuvio-2"));
        assert.equal(now.activeId, "nuvio-2");
        assert.equal(kid !== null, child, "the app itself reads this setting as a child");
        assert.equal(now.pickerOpen, false);
        await act(() => (where === "here" ? deleteNuvioProfile(2) : pullNuvioProfiles()));
        assert.equal(now.activeId, "nuvio-1");
        assert.equal(now.pickerOpen, child);
        assert.equal(localStorage.getItem("harbor.nuvio.kid.2"), null, "the slot is clean again");
      } finally {
        await act(async () => root.unmount());
      }
    });
