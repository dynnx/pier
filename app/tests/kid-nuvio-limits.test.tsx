import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { useActiveKid } = await import("../src/lib/profiles.tsx");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { loadCurfew, saveCurfew } = await import("../src/lib/curfew.ts");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { CurfewGuard } = await import("../src/components/curfew-guard.tsx");

let kid: ReturnType<typeof useActiveKid>;
function Look() {
  kid = useActiveKid();
  return null;
}
const page = () =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Look />
          <CurfewGuard />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const sam = () => now.profiles.find((one) => one.name === "Sam");
const LIMITS = { age: 5, curfewMinutes: 30, parentPinHash: "a".repeat(64) };
const keep = (slot: number, kid: object) =>
  localStorage.setItem(nuvioKidKey(slot), JSON.stringify(kid));
const isOver = () => document.body.textContent!.includes("Time's up!");

/** What Nuvio itself says of Sam's profile, which is nothing for one made a child's in Pier. */
function nuvioSays(is_kids: boolean) {
  const state = loadNuvioState();
  state.profiles[1].is_kids = is_kids;
  saveNuvioState(state);
}

test("a child's Nuvio profile has the limits that were set in Pier", async () => {
  twoPeople("Nuvio");
  nuvioSays(false);
  keep(2, LIMITS);
  const day = new Date();
  const date = `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
  saveCurfew("nuvio-2", { date, seconds: 31 * 60, unlocked: false });
  const close = await page();
  try {
    assert.deepEqual(sam()?.kid, LIMITS);
    assert.equal(isOver(), false, "not for the grown-up");
    await open("Sam");
    assert.deepEqual(now.activeProfile?.kid, LIMITS, "the Kids page follows from this");
    assert.deepEqual(kid, LIMITS);
    assert.ok(isOver(), "31 of the 30 minutes are used");
  } finally {
    await close();
  }
});

test("a change of the limits counts at once, and a child called so by Nuvio alone is one", async () => {
  twoPeople("Nuvio");
  localStorage.removeItem(nuvioKidKey(2));
  const close = await page();
  try {
    await open("Sam");
    const plain = { age: 7, curfewMinutes: null, parentPinHash: null };
    assert.deepEqual(now.activeProfile?.kid, plain);
    assert.deepEqual(kid, plain, "both ways of asking agree");
    keep(2, LIMITS);
    await act(async () => window.dispatchEvent(new Event("harbor:nuvio-profile-changed")));
    await wait();
    assert.deepEqual(now.activeProfile?.kid, LIMITS);
    assert.deepEqual(kid, LIMITS);
  } finally {
    await close();
  }
});

test("the first Nuvio profile is never a child's", async () => {
  twoPeople("Nuvio");
  keep(1, LIMITS);
  const close = await page();
  try {
    assert.equal(now.activeProfile?.name, "Alex");
    assert.equal(now.activeProfile?.kid, null);
    assert.equal(kid, null);
  } finally {
    await close();
  }
});

for (const home of ["Pier", "Nuvio"] as const)
  test(`${home}: "Switch profile" on "Time's up!" shows the list, and closing that brings it back`, async () => {
    twoPeople(home);
    const close = await page();
    try {
      await open("Sam");
      if (home === "Nuvio") keep(2, { ...LIMITS, parentPinHash: null });
      else
        await act(async () =>
          now.updateProfile("sam", { kid: { ...LIMITS, parentPinHash: null } }),
        );
      saveCurfew(sam()!.id, { ...loadCurfew(sam()!.id), seconds: 31 * 60 });
      await open("Alex");
      await open("Sam");
      assert.ok(isOver());
      const press = [...document.querySelectorAll("button")].find(
        (one) => one.textContent === "Switch profile",
      )!;
      await act(async () => press.click());
      assert.equal(now.pickerOpen, true);
      assert.equal(isOver(), false, "it covered the list");
      await act(async () => now.closePicker());
      assert.ok(isOver());
    } finally {
      await close();
    }
  });
