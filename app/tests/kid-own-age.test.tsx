// BUG 609, 633: a child can't raise its own age, PIN or no PIN. Only a grown-up's profile changes it.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { KIDS_AGES, useKidsAge } = await import("../src/lib/kids-age.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { isNuvioProfileUnlocked, rememberNuvioPin } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { PROFILES_KEY, SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");

const KIM = "1357";
const KID = { age: 7, curfewMinutes: 60, parentPinHash: null };
let ages: ReturnType<typeof useKidsAge>;
let now: ReturnType<typeof useProfiles>;
function Page() {
  ages = useKidsAge();
  now = useProfiles();
  return null;
}
let seed = () => {};
function Pier() {
  // The helper starts with an empty storage, so the profiles are put there before they are read.
  if (!localStorage.getItem(SHARED_KEY)) seed();
  return (
    <ProfilesProvider>
      <Page />
    </ProfilesProvider>
  );
}

/** Alex (the main profile) and Kim are grown-ups, Robin is a child. */
async function start(pin: string | null, robin: object = {}, active = "robin") {
  const plain = { avatar: null, color: "#7dd3fc", shareStremioWith: null, kid: null };
  const passwordHash = pin && (await hashProfilePassword(pin));
  const household = [
    { ...plain, id: "alex", name: "Alex", createdAt: 1, isPrimary: true, passwordHash: null },
    { ...plain, id: "kim", name: "Kim", createdAt: 2, isPrimary: false, passwordHash },
    {
      ...plain,
      id: "robin",
      name: "Robin",
      createdAt: 3,
      isPrimary: false,
      passwordHash: null,
      kid: { ...KID, ...robin },
    },
  ];
  seed = () => {
    localStorage.setItem(PROFILES_KEY, JSON.stringify({ profiles: household, activeId: active }));
    localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "stremio" }));
  };
  const page = await renderElement(<Pier />);
  assert.equal(now.activeId, active);
  return page.unmount;
}

const robin = () => now.profiles.find((one) => one.id === "robin")!.kid!;
const asks = () => !!document.querySelector('[role="dialog"]');

/** Every step is tried. A lower one narrows the page and is not saved. */
async function triesAll(limit: number, saved?: () => number) {
  for (const age of KIDS_AGES) {
    await act(() => ages.setAge(age));
    assert.equal(ages.age, Math.min(age, limit), `asked for ${age}`);
    if (saved) assert.equal(saved(), limit, `asked for ${age}`);
    assert.ok(!asks());
  }
  assert.ok(ages.ages.every((age) => age <= limit));
}

for (const [what, pin, more] of [
  ["a grown-up has a PIN", KIM, {}],
  ["it still waits for its parent PIN", KIM, { pinWanted: true }],
  ["it has a parent PIN", null, { parentPinHash: await hashProfilePassword("2468") }],
  ["nobody has a PIN", null, {}],
] as const)
  test(`a child can't raise its own age: ${what}`, async () => {
    const close = await start(pin, more);
    try {
      await triesAll(7, () => robin().age);
      assert.equal(robin().curfewMinutes, 60, "the other limits stay");
      assert.equal(now.activeId, "robin");
    } finally {
      await close();
    }
  });

test("a grown-up changes the child's age from their own profile", async () => {
  const close = await start(null, {}, "alex");
  try {
    // What a grown-up looks at on the Kids page changes nothing for the child.
    await act(() => ages.setAge(5));
    assert.equal(ages.age, 5);
    assert.equal(robin().age, 7);
    await act(() => now.updateProfile("robin", { kid: { ...robin(), age: 12 } }));
    assert.equal(robin().age, 12);
    await act(async () => void now.selectProfile("robin"));
    assert.equal(now.activeId, "robin");
    await triesAll(12, () => robin().age);
  } finally {
    await close();
  }
});

test("another device taking the grown-up's PIN away opens no higher age", async () => {
  const close = await start(KIM);
  try {
    await act(async () => {
      const replaceWith = readLocalRoster().filter((one) => one.name !== "Kim");
      applyRoster({ replaceWith, dropLocalIds: ["kim"], syncIdByLocalId: {} });
    });
    assert.equal(now.profiles.length, 2);
    await triesAll(7, () => robin().age);
  } finally {
    await close();
  }
});

for (const pin of [KIM, null])
  test(`Nuvio: a child can't raise its age ${pin ? "where a grown-up has a PIN" : "while nobody has a PIN"}`, async () => {
    const place = (profile_index: number, name: string, more: object) => ({
      ...{ id: "", user_id: "", profile_index, name, is_kids: false, pin_enabled: false },
      ...more,
    });
    seed = () => {
      localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
      saveNuvioState({
        session: null,
        profiles: [
          place(1, "Alex", {}),
          place(2, "Kim", { pin_enabled: !!pin }),
          place(3, "Robin", { is_kids: true }),
        ],
        activeProfileIndex: 3,
        lastSyncedAt: null,
      });
    };
    const page = await renderElement(<Pier />);
    if (pin) await rememberNuvioPin(2, pin);
    try {
      assert.equal(now.activeProfile?.name, "Robin");
      await triesAll(7);
      assert.equal(isNuvioProfileUnlocked(2), false, "that opens no way into Kim's profile");
    } finally {
      await page.unmount();
    }
  });
