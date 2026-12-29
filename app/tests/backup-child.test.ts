import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { getAllSecrets, getSecret, setSecret } = await import("../src/lib/secret-store.ts");

const [ADULT, CHILD] = ["p_a_a", "p_b_b"];
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const SHARED_KEYS = "harbor.settings-secrets.v1.shared";
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
const secret = (key: string) => JSON.parse(getSecret(key) ?? "null");
/** All that is on the device. Without the Mac's own file for them, the sign-ins are in here too. */
const everything = () =>
  Array.from({ length: localStorage.length }, (_, i) =>
    localStorage.getItem(localStorage.key(i)!),
  ).join();

function device(open: string, childShares = true) {
  localStorage.clear();
  for (const key of Object.keys(getAllSecrets())) setSecret(key, null);
  const one = (id: string, kid: unknown, settingsLinked: boolean) => ({
    id,
    name: id,
    isPrimary: !kid,
    createdAt: 1,
    settingsLinked,
    kid,
  });
  put("harbor.profiles.v1", {
    activeId: open,
    profiles: [one(ADULT, null, true), one(CHILD, KID, childShares)],
  });
}

/** Everything a grown-up has, each key and sign-in with "MADEUP" in it. */
function grownUpThings() {
  setSecret(`harbor.trakt.session.v1.${ADULT}`, JSON.stringify({ access_token: "MADEUP" }));
  setSecret(`harbor.trakt.session.v1.${CHILD}`, JSON.stringify({ access_token: "MADEUP" }));
  setSecret("harbor.simkl.session.v1", JSON.stringify({ access_token: "MADEUP" }));
  setSecret("harbor.sports.api-sports.v1", "MADEUP");
  setSecret(SHARED_KEYS, JSON.stringify({ rdKey: "MADEUP" }));
  put("harbor.settings.shared", { region: "SE", omdbKey: "MADEUP" });
  put("harbor.installed-addons", [
    { id: "a", transportUrl: "https://v3-cinemeta.strem.io/manifest.json", installedAt: 1 },
    { id: "b", transportUrl: "https://x.example/debrid=MADEUP/manifest.json", installedAt: 1 },
  ]);
  put("harbor.iptv.playlists.v1", [
    { id: "1", kind: "m3u", url: "https://tv.example/a.m3u" },
    { id: "2", kind: "xtream", url: "https://tv.example" },
  ]);
  setSecret("harbor.iptv.credentials.v1", JSON.stringify({ 2: { password: "MADEUP" } }));
  put(`harbor.watchlist.v1.${ADULT}`, [{ id: "tt1" }]);
}
const file = async () => {
  const parsed = parseBackup(JSON.stringify(await buildBackup()));
  assert.ok(parsed.ok);
  return parsed.backup;
};

test("while a child is open no key and no sign-in comes back, and the restore says so", async () => {
  device(ADULT);
  grownUpThings();
  const backup = await file();
  assert.match(Object.values(backup.data).join(), /MADEUP/);
  device(CHILD);
  setSecret(SHARED_KEYS, JSON.stringify({ tmdbKey: "here" }));
  setSecret(`harbor.trakt.session.v1.${CHILD}`, JSON.stringify({ access_token: "here" }));
  // The file opens the child's profile again.
  backup.data["harbor.profiles.v1"] = localStorage.getItem("harbor.profiles.v1")!;
  assert.deepEqual(await applyBackup(backup), ["signIns"]);
  assert.doesNotMatch(everything(), /MADEUP/);
  // What was here stays, and everything else is back.
  assert.equal(secret(SHARED_KEYS).tmdbKey, "here");
  assert.equal(secret(`harbor.trakt.session.v1.${CHILD}`).access_token, "here");
  assert.deepEqual(get(`harbor.watchlist.v1.${ADULT}`), [{ id: "tt1" }]);
  assert.equal(get("harbor.settings.shared").region, "SE");
  assert.deepEqual(
    get("harbor.installed-addons").map((one: { id: string }) => one.id),
    ["a"],
  );
  assert.deepEqual(
    get("harbor.iptv.playlists.v1").map((one: { id: string }) => one.id),
    ["1"],
  );
});

test("the same while a child of Nuvio is open, and not for the first profile there", async () => {
  for (const [slot, here, gets] of [
    [2, true, false],
    // Only Nuvio says so yet.
    [2, false, false],
    [1, true, true],
  ] as const) {
    device(ADULT);
    grownUpThings();
    const backup = await file();
    device(ADULT);
    put("harbor.nuvio.state.v1", {
      activeProfileIndex: slot,
      profiles: [{ profile_index: slot, is_kids: true }],
    });
    localStorage.setItem("harbor.account-provider", "nuvio");
    if (here) put(`harbor.nuvio.kid.${slot}`, KID);
    const told = await applyBackup(backup);
    assert.equal(/MADEUP/.test(everything()), gets);
    assert.deepEqual(told, gets ? [] : ["signIns"]);
  }
});

test("a file without any key says nothing about them to a child", async () => {
  device(ADULT);
  put(`harbor.watchlist.v1.${ADULT}`, [{ id: "tt1" }]);
  const backup = await file();
  device(CHILD);
  assert.deepEqual(await applyBackup(backup), []);
});

test("a child who is open in the file gets no key that is not theirs", async () => {
  for (const settings of [true, false]) {
    device(CHILD, false);
    setSecret("harbor.mal.session.v1", JSON.stringify({ access_token: "MADEUP" }));
    setSecret(`harbor.trakt.session.v1.${CHILD}`, JSON.stringify({ access_token: "own" }));
    setSecret(SHARED_KEYS, JSON.stringify({ rdKey: "MADEUP" }));
    if (settings) put("harbor.settings.shared", { region: "SE", omdbKey: "MADEUP" });
    const backup = await file();
    // A new device, before anybody is there.
    localStorage.clear();
    for (const key of Object.keys(getAllSecrets())) setSecret(key, null);
    assert.deepEqual(await applyBackup(backup), ["signIns"]);
    assert.equal(secret(`harbor.mal.session.v1.${CHILD}`), null);
    assert.equal(secret(`harbor.settings-secrets.v1.${CHILD}`)?.rdKey, undefined);
    assert.equal(secret(`harbor.settings-secrets.v1.${CHILD}`)?.omdbKey, undefined);
    assert.doesNotMatch(localStorage.getItem(`harbor.settings.${CHILD}`) ?? "", /MADEUP/);
    if (settings) assert.equal(get(`harbor.settings.${CHILD}`).region, "SE");
    // Their own is theirs, and the grown-ups have everybody's again.
    assert.equal(secret(`harbor.trakt.session.v1.${CHILD}`).access_token, "own");
    assert.equal(secret(SHARED_KEYS).rdKey, "MADEUP");
  }
});
