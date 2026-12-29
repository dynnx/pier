// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import ts from "typescript";
import * as backupPins from "../src/lib/backup-pins.ts";
import * as serverKey from "../src/lib/server-key.ts";

const ownAccounts = await import("../src/lib/backup-own-accounts.ts");

// The real secret store and session helper run over an in-memory localStorage and a fake secrets.json.
const MIRROR = "harbor.stremio.session.v1";
const SESSION = JSON.stringify({ authKey: "fake-key-a", user: { _id: "fixture-a" } });
const OTHER = JSON.stringify({ authKey: "fake-key-b", user: { _id: "fixture-b" } });
const ROSTER = JSON.stringify({
  activeId: "p_main",
  profiles: [{ id: "p_main", isPrimary: true }, { id: "p_kid" }],
});

type Api = {
  loadSecrets: () => Promise<void>;
  flushSecrets: () => Promise<void>;
  getAllSecrets: () => Record<string, string>;
  writeStremioSession: (profileId: string, raw: string | null) => void;
  restoreStremioSessions: () => void;
};

function compile(file: string, require: (name: string) => unknown): Record<string, unknown> {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", outputText)(require, module, module.exports);
  return module.exports;
}

function harness({
  local = {} as Record<string, string>,
  secrets = {} as Record<string, string> | null,
} = {}) {
  const values = new Map(Object.entries(local));
  const disk = secrets == null ? null : { ...secrets };
  const g = globalThis as Record<string, unknown>;
  const original = { window: g.window, localStorage: g.localStorage };
  g.window = {
    setTimeout: (fn: () => void) => {
      fn();
      return 1;
    },
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  g.localStorage = {
    get length() {
      return values.size;
    },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
  };
  const secretStore = compile("../src/lib/secret-store.ts", (name) => {
    if (name === "@tauri-apps/api/core") {
      return {
        invoke: async (command: string, args: { content: string }) => {
          if (disk == null) throw new Error("not in Tauri");
          if (command === "secrets_read") return JSON.stringify(disk);
          if (command === "secrets_write") {
            for (const key of Object.keys(disk)) delete disk[key];
            Object.assign(disk, JSON.parse(args.content));
          }
          return null;
        },
      };
    }
    if (name === "./active-profile-id") return { profilesForSessionAdoption: () => [] };
    if (name === "./restored-roster") return { isRestoredKept: () => false };
    if (name === "./settings/secret-fields") {
      return { SETTINGS_SECRETS_PREFIX: "harbor.settings-secrets.v1" };
    }
    throw new Error(`Unexpected import: ${name}`);
  });
  const session = compile("../src/lib/stremio-session.ts", (name) => {
    if (name === "./secret-store") return secretStore;
    throw new Error(`Unexpected import: ${name}`);
  });
  return {
    api: { ...secretStore, ...session } as unknown as Api,
    values,
    disk,
    restore: () => {
      g.window = original.window;
      g.localStorage = original.localStorage;
    },
  };
}

test("a wiped WebView gets the session of a restored roster profile back from secrets.json", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": ROSTER },
    secrets: { [`${MIRROR}.p_main`]: SESSION },
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    assert.equal(h.values.get("harbor.auth.p_main"), SESSION);
    assert.equal(h.values.has("harbor.auth.p_kid"), false);
  } finally {
    h.restore();
  }
});

test("signing out removes the mirror so a later wipe cannot sign the profile back in", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": ROSTER, "harbor.auth.p_main": SESSION },
    secrets: { [`${MIRROR}.p_main`]: SESSION },
  });
  try {
    await h.api.loadSecrets();
    h.api.writeStremioSession("p_main", null);
    await h.api.flushSecrets();
    assert.equal(h.values.has("harbor.auth.p_main"), false);
    assert.equal(h.disk?.[`${MIRROR}.p_main`], undefined);
    h.values.clear();
    h.values.set("harbor.profiles.v1", ROSTER);
    h.api.restoreStremioSessions();
    assert.equal(h.values.has("harbor.auth.p_main"), false);
  } finally {
    h.restore();
  }
});

test("a sign-in made before secrets.json is read is mirrored once it is", async () => {
  const h = harness({ local: { "harbor.profiles.v1": ROSTER }, secrets: {} });
  try {
    h.api.writeStremioSession("p_kid", OTHER);
    await h.api.loadSecrets();
    await h.api.flushSecrets();
    assert.equal(h.values.get("harbor.auth.p_kid"), OTHER);
    assert.equal(h.disk?.[`${MIRROR}.p_kid`], OTHER);
  } finally {
    h.restore();
  }
});

test("an existing user's session already in localStorage is mirrored at boot", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": ROSTER, "harbor.auth.p_main": SESSION },
    secrets: {},
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    await h.api.flushSecrets();
    assert.equal(h.disk?.[`${MIRROR}.p_main`], SESSION);
    assert.equal(h.values.get("harbor.auth.p_main"), SESSION);
  } finally {
    h.restore();
  }
});

test("a session already in localStorage is never overwritten by its mirror", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": ROSTER, "harbor.auth.p_main": OTHER },
    secrets: { [`${MIRROR}.p_main`]: SESSION },
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    await h.api.flushSecrets();
    assert.equal(h.values.get("harbor.auth.p_main"), OTHER);
    assert.equal(h.disk?.[`${MIRROR}.p_main`], OTHER, "the mirror follows the working copy");
  } finally {
    h.restore();
  }
});

test("no session is restored for a profile missing from the roster", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": ROSTER },
    secrets: { [`${MIRROR}.p_gone`]: SESSION, [`${MIRROR}.default`]: OTHER },
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    assert.equal(h.values.has("harbor.auth.p_gone"), false);
    assert.equal(h.values.has("harbor.auth.default"), false);
  } finally {
    h.restore();
  }
});

const MARKER_ROSTER = JSON.stringify({
  activeId: "migrated.v1",
  profiles: [{ id: "migrated.v1" }],
});

test("the legacy migration marker is never mirrored", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": MARKER_ROSTER, "harbor.auth.migrated.v1": "1" },
    secrets: {},
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    h.api.writeStremioSession("migrated.v1", "1");
    await h.api.flushSecrets();
    assert.deepEqual(h.api.getAllSecrets(), {});
  } finally {
    h.restore();
  }
});

test("the legacy migration marker is never restored", async () => {
  const h = harness({
    local: { "harbor.profiles.v1": MARKER_ROSTER },
    secrets: { [`${MIRROR}.migrated.v1`]: "1" },
  });
  try {
    await h.api.loadSecrets();
    h.api.restoreStremioSessions();
    assert.equal(h.values.has("harbor.auth.migrated.v1"), false);
  } finally {
    h.restore();
  }
});

test("backups leave out the session mirror like the harbor.auth keys themselves", async () => {
  const h = harness({ local: { "harbor.profiles.v1": ROSTER } });
  const mirror = { [`${MIRROR}.p_main`]: SESSION, "harbor.trakt.session.v1": "{}" };
  const empty = {};
  const mocks: Record<string, unknown> = {
    "@/lib/download-text": empty,
    "@/lib/profile-sync/backup-payload": { buildSyncBackup: () => ({}) },
    "@/lib/music/backup-lists": {
      musicListsForBackup: async () => ({ data: {}, unread: false }),
      takeMusicLists: () => ({}),
      restoreMusicLists: async () => {},
    },
    "@/lib/music/first-library": {
      usedPlaces: () => [],
      sharedCameBack: () => {},
      firstLibraryOwner: () => "default",
    },
    "@/lib/music/backup-library": {
      hasSongsHere: async () => false,
      musicLibrariesForBackup: async () => ({ libraries: {}, unread: false }),
      musicOwners: () => new Set(),
      readMusicLibraries: () => null,
      restoreMusicLibraries: async () => {},
    },
    "./custom-themes": { customThemesForBackup: async () => ({ text: null, unread: false }) },
    "./custom-artwork-data": { ARTWORK_KEY: "harbor.custom-artwork.v1" },
    "./backup-without-keys": {},
    "./backup-sign-ins": {
      SIGN_IN_KEYS: [],
      rememberSignInsToRepeat: () => {},
      signInsIn: () => [],
      syncFor: (sync: unknown) => sync,
      withoutSignIns: (data: unknown) => data,
    },
    "./backup-own-accounts": ownAccounts,
    "./backup-own-entries": {},
    "./feed/restore-shared": { ownListsFrom: () => ({}) },
    "./backup-pins": backupPins,
    "./server-key": serverKey,
    "./backup-people": {
      keepAccounts: (file: string) => file,
      keepNuvioKids: () => {},
      nuvioStateName: () => "harbor.nuvio.state.v1",
    },
    "./backup-who-is-open": {
      keepWhoIsOpen: (file: string) => file,
      keepWhoIsOpenOnNuvio: (file: string) => file,
      openIn: (file?: string) => (file ? (JSON.parse(file).activeId ?? null) : null),
    },
    "@/lib/taken-off": { isTakenOffKey: () => false },
    "@/lib/player/home-allowed": { HOME_ALLOWED_KEY: "harbor.home-allowed.v1" },
    "@/lib/tv-link/cleared": { CLEARED_KEY: "harbor.tvlink.cleared.v1", noteRestored: () => {} },
    "./backup-join": { joinWithOwn: () => undefined },
    "./backup-for-child": {},
    "./child-open": { childIsOpen: () => false },
    "./backup-own-lists": {
      addOwnLists: () => {},
      ownListOf: () => null,
      shareOut: (file: unknown) => file,
    },
    "@/lib/own-lists": {
      noteNewPeople: () => {},
      noteOwnLists: () => {},
      OWN_LISTS_KEY: "harbor.own-lists.v1",
    },
    "./backup-extras": {
      buildExtras: async () => undefined,
      readExtras: () => undefined,
      isStreamSignIn: () => false,
      keepStreamSignIns: async () => {},
    },
    "./font-storage": { allFontData: async () => ({}) },
    "@/lib/theme-storage": { loadBgImage: async () => null },
    "@/lib/profiles": { readAllProfilesIdentity: () => [] },
    "@/lib/active-profile-id": { activeProfileId: () => "p_main" },
    "@/lib/secret-store": {
      getAllSecrets: () => ({ ...mirror }),
      isSecretKey: (key: string) => key in mirror,
      STREMIO_SESSION_SECRET_PREFIX: MIRROR,
    },
    "@/lib/storage-recovery": empty,
    "@/lib/durable-store": { flushDurableStore: async () => {} },
    "@/lib/settings/backup-restore": { isSettingsBackupBlob: () => false },
    "@/lib/settings/secret-fields": { isSettingsSecretsKey: () => false },
    "@/lib/iptv/url-credentials": { URL_SECRET_PLACEHOLDER: "***", hasUrlSecrets: () => false },
    "@/lib/local-library": {
      localLibraryReady: async () => {},
      readLocalLibrary: () => ({}),
    },
  };
  try {
    const backup = compile("../src/lib/backup.ts", (name) => {
      assert.ok(Object.hasOwn(mocks, name), `Unexpected import: ${name}`);
      return mocks[name];
    }) as { buildBackup: (sections?: string[]) => Promise<{ data: Record<string, string> }> };
    const exported = await backup.buildBackup();
    assert.equal(exported.data[`${MIRROR}.p_main`], undefined);
    assert.equal(exported.data["harbor.trakt.session.v1"], "{}", "other sessions still export");
  } finally {
    h.restore();
  }
});

test("off Tauri the session stays in localStorage alone, with no mirror key", async () => {
  const h = harness({ local: { "harbor.profiles.v1": ROSTER }, secrets: null });
  try {
    await h.api.loadSecrets();
    h.api.writeStremioSession("p_main", SESSION);
    h.api.restoreStremioSessions();
    assert.deepEqual([...h.values.keys()].sort(), ["harbor.auth.p_main", "harbor.profiles.v1"]);
  } finally {
    h.restore();
  }
});
