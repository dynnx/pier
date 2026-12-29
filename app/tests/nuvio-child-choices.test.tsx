import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { useKidsAge } = await import("../src/lib/kids-age.ts");
const { useActiveKid } = await import("../src/lib/profiles.tsx");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { loadNuvioState, saveNuvioState, withGrownUp } =
  await import("../src/lib/nuvio/nuvio-client.ts");
const { pullNuvioProfiles } = await import("../src/lib/nuvio/nuvio-profiles.ts");

let age: ReturnType<typeof useKidsAge>;
let kid: ReturnType<typeof useActiveKid>;
function Look() {
  age = useKidsAge();
  kid = useActiveKid();
  return null;
}
const sam = () => now.profiles.find((one) => one.name === "Sam")!;
const KID = { age: 5, curfewMinutes: 30, parentPinHash: null };

/** Two people at Nuvio, where Sam is a child's profile, and nothing chosen in Pier yet. */
async function atNuvio(deviceAge?: number) {
  twoPeople("Nuvio");
  localStorage.removeItem(nuvioKidKey(2));
  if (deviceAge) localStorage.setItem("harbor.kids.age", String(deviceAge));
  const close = await mount(<Look />);
  await open("Sam");
  return close;
}

test("the kids' pages follow the age set in Pier for a Nuvio profile", async () => {
  const close = await atNuvio(3);
  try {
    assert.equal(age.age, 3, "with nothing chosen for Sam, the device's own choice counts");
    assert.deepEqual(age.ages, [3], "Ages goes no further than that");
    await act(async () => age.setAge(5));
    assert.equal(age.age, 3);
    assert.equal(localStorage.getItem(nuvioKidKey(2)), null);
    await act(async () => now.updateProfile(sam().id, { kid: KID }));
    await wait();
    assert.deepEqual(sam().kid, KID);
    assert.equal(age.age, 5);
    await act(async () => age.setAge(3));
    await wait();
    assert.equal(age.age, 3);
    assert.deepEqual(kid, KID, "Ages only narrows the page, the age a parent set stays");
    await act(async () => age.setAge(5));
    await act(async () =>
      now.updateProfile(sam().id, { kid: { ...KID, parentPinHash: "a parent PIN" } }),
    );
    await wait();
    assert.equal(age.age, 5);
  } finally {
    await close();
  }
});

test("kids turned off in Pier stays off, until Nuvio has said something else", async () => {
  let close = await atNuvio();
  try {
    assert.ok(sam().kid);
    await open("Alex");
    await act(async () => now.updateProfile(sam().id, { kid: null }));
    await wait();
    assert.equal(sam().kid, null);
    await close();
    close = await mount(<Look />);
    assert.equal(sam().kid, null, "after a restart too");
    await open("Sam");
    assert.equal(kid, null);
    const people = loadNuvioState().profiles;
    assert.equal(withGrownUp([people[1]]).length, 1, "Sam is a grown-up now");

    const says = async (is_kids: boolean) => {
      saveNuvioState({
        ...loadNuvioState(),
        session: { access_token: "made-up", user: { id: "acc" } } as never,
      });
      globalThis.fetch = window.fetch = async (url) =>
        Response.json(
          String(url).includes("sync_pull_profiles")
            ? people.map((one) => ({ ...one, is_kids: one.profile_index === 2 && is_kids }))
            : {},
        );
      await act(async () => void (await pullNuvioProfiles()));
      await wait();
    };
    await says(true);
    assert.equal(sam().kid, null);
    await says(false);
    assert.equal(sam().kid, null);
    await says(true);
    assert.ok(sam().kid, "a child's again, said anew");
  } finally {
    await close();
  }
});

test("whom a grown-up made one of them in Pier is a grown-up for a backup and a restore too", async () => {
  const { childIsOpen } = await import("../src/lib/child-open.ts");
  const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
  const as = (id: string) =>
    saveNuvioState({
      ...loadNuvioState(),
      session: { access_token: "made-up", user: { id } } as never,
    });
  const restore = async (text: string) => {
    const read = parseBackup(text);
    assert.ok(read.ok);
    await applyBackup(read.backup);
  };
  let close = await atNuvio();
  try {
    assert.equal(childIsOpen(), true, "a child by Nuvio's word");
    await open("Alex");
    await act(async () => now.updateProfile(sam().id, { kid: null }));
    await wait();
    await open("Sam");
    assert.equal(childIsOpen(), false);

    as("one");
    const file = JSON.stringify(await buildBackup());
    await restore(file);
    assert.equal(childIsOpen(), false, "the same account");
    assert.equal(loadNuvioState().activeProfileIndex, 2);

    // Another account is here, with a child in that place.
    await close();
    as("two");
    localStorage.setItem(nuvioKidKey(2), JSON.stringify(KID));
    close = await mount(<Look />);
    await open("Alex");
    await close();
    await restore(file);
    close = await mount(<Look />);
    assert.equal(loadNuvioState().session?.user?.id, "one");
    assert.equal(sam().kid, null, "not a child without a PIN");
  } finally {
    await close();
  }
});

test("a child by Nuvio's word has own books, and a grown-up made in Pier sees the grown-ups'", async () => {
  const { ebookLibrary, toggleEBookLibrary } = await import("../src/lib/ebook/library.ts");
  const { buildBackup } = await import("../src/lib/backup.ts");
  const book = (title: string) => ({
    id: `source:made-up:${title}`,
    source: "source" as const,
    providerId: "made-up",
    sourceItemId: title,
    title,
    authors: [],
    description: "",
    genres: [],
  });
  const titles = () => ebookLibrary().map((one) => one.title);
  const close = await atNuvio();
  try {
    await open("Alex");
    toggleEBookLibrary(book("Hers"));
    await open("Sam");
    assert.deepEqual(titles(), [], "nothing is set for Sam here, but Nuvio says a child");
    toggleEBookLibrary(book("Sam's"));
    const { data } = await buildBackup();
    assert.match(data["harbor.ebook.library.v1.nuvio-2"] ?? "", /Sam's/);

    await open("Alex");
    assert.deepEqual(titles(), ["Hers"]);
    await act(async () => now.updateProfile(sam().id, { kid: null }));
    await wait();
    await open("Sam");
    assert.deepEqual(titles(), ["Hers"]);
  } finally {
    await close();
  }
});
