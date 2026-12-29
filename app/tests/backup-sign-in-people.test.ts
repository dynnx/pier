import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { getAllSecrets, getSecret, readSharedSecret, setSecret } =
  await import("../src/lib/secret-store.ts");

const A = "p_a1_b2";
const B = "p_c3_d4";
const X = "p_e5_f6";
const Y = "p_g7_h8";
const SIGN_INS = [
  "harbor.trakt.session.v1",
  "harbor.simkl.session.v1",
  "harbor.anilist.session.v1",
  "harbor.mal.session.v1",
  "harbor.publicmetadb.session.v1",
  "harbor.refract.key.v1",
  "harbor.plex-auth.device.v1",
];
const MAL = "harbor.mal.session.v1";
const SERVER = "harbor.media-server.token.v1";

/** A device with these people, and nobody signed in anywhere. */
const device = (activeId: string, ...ids: string[]) => {
  localStorage.clear();
  for (const key of Object.keys(getAllSecrets())) setSecret(key, null);
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: ids.map((id, i) => ({ id, name: id, isPrimary: i === 0, createdAt: i + 1 })),
    }),
  );
};
const signIn = (id: string, what = `of ${id}`) => {
  for (const base of SIGN_INS) setSecret(`${base}.${id}`, what);
};
const has = (id: string) => [...new Set(SIGN_INS.map((base) => getSecret(`${base}.${id}`)))];
const restore = async (file: unknown) => {
  const read = parseBackup(JSON.stringify(file));
  assert.ok(read.ok);
  await applyBackup(read.backup);
};
/** A file without a list of profiles. */
const plain = async (data: Record<string, string>) => {
  const { data: _, ...rest } = await buildBackup(["profiles"]);
  return { ...rest, sections: ["accounts", "watchlist"], data };
};

for (const old of [false, true]) {
  const save = async () => {
    const file = await buildBackup();
    if (old) delete file.sections;
    return file;
  };
  const kind = old ? "old file" : "full file";

  for (const open of [A, B]) {
    test(`${kind}: everybody gets their own sign-ins back, ${open} is open`, async () => {
      device(A, A, B);
      signIn(A);
      signIn(B);
      const file = await save();
      device(open, A, B);
      signIn(A, "newer");
      await restore(file);
      assert.deepEqual([has(A), has(B)], [[`of ${A}`], [`of ${B}`]]);
    });
  }

  test(`${kind}: on a new device too, where nobody of the file is yet`, async () => {
    device(B, A, B);
    signIn(A);
    signIn(B);
    const file = await save();
    device(X, X);
    await restore(file);
    assert.deepEqual([has(A), has(B), has(X)], [[`of ${A}`], [`of ${B}`], [null]]);
  });

  test(`${kind}: one of a deleted profile goes to nobody`, async () => {
    device(A, A, B);
    signIn(A);
    signIn(X);
    const file = await save();
    device(B, A, B);
    await restore(file);
    assert.deepEqual([has(A), has(B), has(X)], [[`of ${A}`], [null], [null]]);
  });

  test(`${kind}: every media server keeps its own key, with its own person`, async () => {
    device(A, A, B);
    const keys = [`${SERVER}.${A}.one`, `${SERVER}.${A}.two`, `${SERVER}.${B}.three`];
    for (const key of keys) setSecret(key, `for ${key}`);
    const file = await save();
    device(B, A, B);
    await restore(file);
    assert.deepEqual(
      keys.map((key) => getSecret(key)),
      keys.map((key) => `for ${key}`),
    );
  });

  test(`${kind}: one from before there were profiles is for who is open, not over their own`, async () => {
    device(A, A, B);
    setSecret(`${MAL}.${A}`, "own");
    setSecret(MAL, "bare");
    const file = await save();
    device(A, A, B);
    await restore(file);
    assert.equal(getSecret(`${MAL}.${A}`), "own");
    // The file also says who was open: it was made with the other one open.
    const people = JSON.parse(file.data["harbor.profiles.v1"]);
    file.data["harbor.profiles.v1"] = JSON.stringify({ ...people, activeId: B });
    device(A, A, B);
    await restore(file);
    assert.deepEqual([getSecret(`${MAL}.${A}`), getSecret(`${MAL}.${B}`)], ["own", "bare"]);
  });
}

test("no list of profiles: whoever is here gets their own, someone else's stays out", async () => {
  device(B, A, B);
  await restore(await plain({ [`${MAL}.${A}`]: "A", [`${MAL}.${X}`]: "X" }));
  assert.deepEqual([getSecret(`${MAL}.${A}`), getSecret(`${MAL}.${B}`)], ["A", null]);
  assert.equal(getSecret(`${MAL}.${X}`), null);
});

test("no list of profiles: of several people who aren't here nobody's is given away", async () => {
  device(A, A);
  await restore(await plain({ [`${MAL}.${X}`]: "X", [`${MAL}.${Y}`]: "Y" }));
  assert.equal(getSecret(`${MAL}.${A}`), null);
});

test("no list of profiles: a person who isn't here but has a list keeps the sign-in apart", async () => {
  device(A, A);
  const list = JSON.stringify([{ id: "tt1", type: "movie", name: "One", addedAt: 1 }]);
  await restore(await plain({ [`harbor.watchlist.v1.${A}`]: list, [`${MAL}.${X}`]: "X" }));
  assert.equal(getSecret(`${MAL}.${A}`), null);
});

test("no list of profiles: the only person of the file is who is open, without replacing", async () => {
  device(A, A);
  const file = await plain({ [`${MAL}.${X}`]: "X" });
  await restore(file);
  assert.equal(getSecret(`${MAL}.${A}`), "X");
  setSecret(`${MAL}.${A}`, "own");
  await restore(file);
  assert.equal(getSecret(`${MAL}.${A}`), "own");
});

for (const key of [MAL, `${MAL}.default`])
  test(`a file that names nobody (${key}) goes to who is open`, async () => {
    device(B, A, B);
    setSecret(`${MAL}.${B}`, "before");
    await restore(await plain({ [key]: "nobody's" }));
    assert.deepEqual([getSecret(`${MAL}.${A}`), getSecret(`${MAL}.${B}`)], [null, "nobody's"]);
  });

for (const base of ["harbor.trakt.session.v1", "harbor.simkl.session.v1", "harbor.refract.key.v1"])
  test(`${base}: the one everybody uses wins over somebody's old copy`, async () => {
    device(B, A, B);
    setSecret(base, "in use");
    setSecret(`${base}.${B}`, "old copy");
    const file = await buildBackup();
    device(X, X);
    await restore(file);
    assert.equal(readSharedSecret(base), "in use");
    device(B, A, B);
    await restore(await plain({ [base]: "in use", [`${base}.${B}`]: "old copy" }));
    assert.equal(readSharedSecret(base), "in use");
    device(B, A, B);
    await restore(await plain({ [`${base}.${A}`]: "only a copy" }));
    assert.equal(readSharedSecret(base), "only a copy");
  });

test("a sign-in that names nobody never goes to the child who was open in the file", async () => {
  const kid = (activeId: string) => {
    device(activeId, A, B);
    const held = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
    held.profiles[1].kid = { maxAge: 7 };
    localStorage.setItem("harbor.profiles.v1", JSON.stringify(held));
  };
  kid(B);
  setSecret(MAL, "nobody's");
  const file = await buildBackup();
  kid(A);
  await restore(file);
  assert.deepEqual([getSecret(`${MAL}.${A}`), getSecret(`${MAL}.${B}`)], [null, null]);
  assert.equal(JSON.parse(localStorage.getItem("harbor.profiles.v1")!).activeId, A);
});

test("Nuvio's list under its old name doesn't change who is open here either", async () => {
  const nuvio = (key: string, activeProfileIndex: number) => {
    device(A, A);
    const state = {
      session: { user: { id: "one" } },
      profiles: [1, 2].map((profile_index) => ({ profile_index, name: `n${profile_index}` })),
      activeProfileIndex,
    };
    localStorage.setItem(key, JSON.stringify(state));
  };
  nuvio("harbor.nuvio.state", 1);
  const file = await buildBackup();
  assert.ok(file.data["harbor.nuvio.state"]);
  nuvio("harbor.nuvio.state", 2);
  await restore(file);
  const { getNuvioActiveSlot } = await import("../src/lib/active-profile-id.ts");
  assert.equal(getNuvioActiveSlot(), 2);
});
