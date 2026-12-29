import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { getAllSecrets, getSecret, setSecret } = await import("../src/lib/secret-store.ts");
const trakt = await import("../src/lib/trakt/session.ts");
const simkl = await import("../src/lib/simkl/session.ts");
const anilist = await import("../src/lib/anilist/session.ts");
const refract = await import("../src/lib/refract/client.ts");
const lastfm = await import("../src/lib/music/lastfm.ts");
const { keepRestoreNote, readRestoreNote, restoreLines, stays } =
  await import("../src/lib/restore-missing.ts");

const A = "p_a1_b2";
const B = "p_c3_d4";
const COMMUNITY = "harbor.theme-session";

/** What a new start does: everybody reads what is stored. */
const start = () => {
  for (const one of [trakt, simkl, anilist]) one.resetForProfile();
};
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
  start();
};
const restore = async (file: unknown) => {
  const read = parseBackup(JSON.stringify(file));
  assert.ok(read.ok);
  const said = await applyBackup(read.backup);
  start();
  return said;
};

const LASTFM = [
  lastfm.LASTFM_API_KEY,
  lastfm.LASTFM_API_SECRET,
  lastfm.LASTFM_SESSION_KEY,
  lastfm.LASTFM_USERNAME,
];
const createdAt = Math.floor(Date.now() / 1000);
const traktOf = (username: string | null, token = `t-${username}`) =>
  trakt.setSession({
    accessToken: token,
    refreshToken: `r-${token}`,
    createdAt,
    expiresIn: 9e5,
    username,
  });
const SERVICES = {
  Trakt: {
    signIn: (who: string) => traktOf(who),
    signOut: () => trakt.setSession(null),
    who: () => trakt.getSession()?.username,
  },
  Simkl: {
    signIn: (who: string) => simkl.setSession({ accessToken: `s-${who}`, username: who }),
    signOut: () => simkl.setSession(null),
    who: () => simkl.getSession()?.username,
  },
  Refract: {
    signIn: (who: string) => refract.saveRefractKey(who),
    signOut: () => refract.saveRefractKey(null),
    who: () => refract.getRefractKey(),
  },
  "Last.fm": {
    signIn: (who: string) => LASTFM.forEach((key) => setSecret(key, who)),
    signOut: () => LASTFM.forEach((key) => setSecret(key, null)),
    who: () => getSecret(lastfm.LASTFM_USERNAME),
  },
} as const;
Object.assign(globalThis.window ?? ((globalThis as { window?: unknown }).window = globalThis), {
  dispatchEvent: () => true,
});

for (const [name, service] of Object.entries(SERVICES)) {
  for (const open of [A, B]) {
    test(`${name}: another account stays and it is said; signed out first, the file's comes (${open})`, async () => {
      device(open, A, B);
      service.signIn("sam");
      const file = await buildBackup();
      device(A, A, B);
      service.signIn("kim");
      assert.deepEqual(await restore(file), [stays(name)]);
      assert.equal(service.who(), "kim");
      service.signOut();
      start();
      assert.ok(!service.who());
      assert.deepEqual(await restore(file), []);
      assert.equal(service.who(), "sam");
    });
  }

  test(`${name}: nothing is said for the same account, or on a device without one`, async () => {
    device(A, A);
    service.signIn("sam");
    const file = await buildBackup();
    assert.deepEqual(await restore(file), []);
    device(A, A);
    assert.deepEqual(await restore(file), []);
    assert.equal(service.who(), "sam");
  });

  test(`${name}: nothing is said when the file has no sign-in`, async () => {
    device(A, A);
    service.signIn("sam");
    const file = await buildBackup(["profiles"]);
    service.signIn("kim");
    assert.deepEqual(await restore(file), []);
    assert.equal(service.who(), "kim");
  });
}

test("a renewed sign-in of the same account is no other account, also when it names nobody", async () => {
  device(A, A);
  traktOf("Sam", "old");
  const file = await buildBackup();
  traktOf("sam", "new");
  assert.deepEqual(await restore(file), []);
  traktOf(null, "nameless");
  assert.deepEqual(await restore(file), []);
});

test("a file of 1.5, with the sign-in under a person, is told the same way", async () => {
  device(A, A);
  traktOf("sam");
  const file = await buildBackup();
  const base = "harbor.trakt.session.v1";
  file.data[`${base}.${A}`] = file.data[base];
  delete file.data[base];
  traktOf("kim");
  assert.deepEqual(await restore(file), [stays("Trakt")]);
  trakt.setSession(null);
  assert.deepEqual(await restore(file), []);
  assert.equal(trakt.getSession()?.username, "sam");
});

test("the only person of a file is somebody else: who is open keeps their AniList and community account", async () => {
  const [community] = [(id: string) => JSON.stringify({ token: id, user: { id, username: id } })];
  const as = (id: string, userId: number) => {
    anilist.setSession({
      accessToken: "a",
      createdAt: 1,
      expiresAt: Date.now() + 9e8,
      userId,
      userName: `n${userId}`,
    });
    traktOf(`n${userId}`);
    localStorage.setItem(`${COMMUNITY}.${id}`, community(`u${userId}`));
  };
  device(B, B);
  as(B, 1);
  const { [`harbor.profiles.v1`]: _, ...data } = (await buildBackup()).data;
  const file = { ...(await buildBackup()), data };
  device(A, A);
  as(A, 2);
  const said = await restore(file);
  assert.deepEqual(said.sort(), [stays("AniList"), stays("Community"), stays("Trakt")]);
  assert.equal(anilist.getSession()?.userId, 2);
  anilist.setSession(null);
  trakt.setSession(null);
  localStorage.removeItem(`${COMMUNITY}.${A}`);
  assert.deepEqual(await restore(file), []);
  assert.equal(anilist.getSession()?.userId, 1);
  assert.equal(trakt.getSession()?.username, "n1");
  assert.equal(localStorage.getItem(`${COMMUNITY}.${A}`), community("u1"));
});

const lastfmParts = () => LASTFM.map((key) => getSecret(key));
const lastfmIs = (...parts: (string | null)[]) =>
  LASTFM.forEach((key, at) => setSecret(key, parts[at] ?? null));

test("Last.fm: a device with only a key takes the file's sign-in with its own key and secret", async () => {
  device(A, A);
  lastfmIs("key1", "secret1", "session1", "sam");
  const file = await buildBackup();
  for (const own of [["key2", "secret2"], ["key2"], ["key1", "secret2"]]) {
    device(A, A);
    lastfmIs(...own);
    assert.deepEqual(await restore(file), []);
    assert.deepEqual(lastfmParts(), ["key1", "secret1", "session1", "sam"]);
  }
  // Stopped after the sign-in was written, and done again at the next start.
  lastfmIs("key2", "secret2", "session1");
  assert.deepEqual(await restore(file), []);
  assert.deepEqual(lastfmParts(), ["key1", "secret1", "session1", "sam"]);
});

test("Last.fm: a signed-in device keeps all four parts, and says so", async () => {
  device(A, A);
  lastfmIs("key1", "secret1", "session1", "sam");
  const file = await buildBackup();
  lastfmIs("key2", "secret2", "session2", "kim");
  assert.deepEqual(await restore(file), [stays("Last.fm")]);
  assert.deepEqual(lastfmParts(), ["key2", "secret2", "session2", "kim"]);
});

test("Last.fm: a file with only a key changes nothing here", async () => {
  device(A, A);
  lastfmIs("key1", "secret1");
  const file = await buildBackup();
  for (const own of [
    ["key2", "secret2", null, null],
    ["key2", "secret2", "session2", "kim"],
  ]) {
    lastfmIs(...own);
    assert.deepEqual(await restore(file), []);
    assert.deepEqual(lastfmParts(), own);
  }
});

test("one line for each, without the account's name, also after a start", () => {
  const said = (text: string, vars?: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (_, name) => vars![name]);
  keepRestoreNote([stays("Trakt"), "fonts"]);
  assert.deepEqual(restoreLines(readRestoreNote(), said), [
    "The backup is restored, but this could not be put back: fonts.",
    "This device stayed signed in to its own Trakt account. To use the one from the backup, sign out of Trakt first, then restore again.",
  ]);
  assert.deepEqual(restoreLines([], said), []);
});
