import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { applyBackup, buildBackup, parseBackup } from "../src/lib/backup.ts";
import * as ebook from "../src/lib/ebook/extensions.ts";
import * as manga from "../src/lib/manga/plugins/store.ts";
import * as mangayomi from "../src/lib/manga/sources/mangayomi/store.ts";
import { getSecret, setSecret } from "../src/lib/secret-store.ts";
import * as streams from "../src/lib/streams/plugins/store.ts";
import * as sites from "../src/lib/video-sites/store.ts";

type Row = Record<string, any>;
const FROM = "https://made-up.invalid/a.json";
const LOGIN = "https://me:LEAK@made-up.invalid/a.json?token=LEAK";
const KINDS: Record<
  string,
  { typed?: string; save: (row: Row) => Promise<void>; all: () => Promise<Row[]>; row: Row }
> = {
  manga: {
    typed: "config",
    save: (row) => manga.savePlugin(row as never),
    all: async () => (await manga.loadInstalledPlugins()) as Row[],
    row: {
      repoUrl: FROM,
      icon: "",
      baseUrl: "",
      source: "",
      fields: [{ key: "a", type: "text", defaultValue: "" }],
    },
  },
  mangayomi: {
    save: (row) => mangayomi.saveMangayomiSource(row as never),
    all: async () => (await mangayomi.loadMangayomiSources()) as Row[],
    row: { repoUrl: FROM, iconUrl: "", baseUrl: "", apiUrl: "", sourceCodeUrl: "", source: "" },
  },
  ebook: {
    typed: "config",
    save: (row) => ebook.restoreEBookExtensions([row as never], []),
    all: async () => (await ebook.loadEBookExtensions(), ebook.installedEBookPlugins() as Row[]),
    row: { repoUrl: FROM, icon: "", baseUrl: "", source: "", description: "" },
  },
  stream: {
    typed: "settingsValues",
    save: (row) => streams.saveStreamPlugin(row as never),
    all: async () => (await streams.loadInstalledStreamPlugins()) as Row[],
    row: {
      repoUrl: FROM,
      icon: "",
      hosts: [""],
      code: "",
      foreign: { manifestUrl: "", module: { deep: [{ er: "" }] }, fields: [] },
      previous: { version: "0", code: "", foreign: { manifestUrl: "", fields: [] } },
      secretKeys: [],
    },
  },
  site: {
    typed: "settings",
    save: (row) => sites.saveSite(row as never),
    all: async () => (await sites.loadSites()) as Row[],
    row: {
      configUrl: FROM,
      config: {
        version: 1,
        sourceUrl: "",
        icon: "",
        allowUrls: [""],
        settings: [],
        changelog: { "1": [""] },
        raw: { platformUrl: "" },
      },
      script: "",
    },
  },
};
const CODE = new Set(["source", "code", "script"]);
const make = (kind: string, id: string, version: number, typed: Row = {}): Row => {
  const { row, typed: field } = KINDS[kind];
  const made = structuredClone({ id, name: id, version: `${version}`, enabled: true, ...row });
  if (made.config) made.config.version = version;
  for (const name of CODE) if (name in made) made[name] = `code ${version}`;
  if (field) made[field] = typed;
  return made;
};
/** Every place in the record that holds text, but for what says which extension it is. */
function places(value: any, path: string[] = []): string[][] {
  if (typeof value === "string")
    return /^(?:id|version|key|type)$/.test(path.at(-1)!) ||
      (path.length === 1 && CODE.has(path[0]))
      ? []
      : [path];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, one]) => places(one, [...path, name]));
}
const at = (row: Row, path: string[]) => path.reduce((value: any, name) => value?.[name], row);
const put = (row: Row, path: string[], value: string) => {
  at(row, path.slice(0, -1))[path.at(-1)!] = value;
  return row;
};
const ALL = (await buildBackup()).sections!;
const WITHOUT = ALL.filter((part) => part !== "sessions");
const file = async (parts = ALL) => JSON.stringify(await buildBackup(parts));
async function restore(text: string) {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
}
const held = async (kind: string, id: string) =>
  (await KINDS[kind].all()).find((one) => one.id === id)!;

for (const kind of Object.keys(KINDS)) {
  test(`${kind}: a sign-in in an address is in no file without the sign-ins, wherever it is`, async () => {
    const { save } = KINDS[kind];
    const spots = places(make(kind, "x", 1)).filter(
      (path) => path[0] !== KINDS[kind].typed || kind === "site",
    );
    assert.ok(spots.length >= 5, String(spots.length));
    for (const path of spots) {
      const name = `${kind} ${path.join(".")}`;
      for (const text of [LOGIN, `See ${LOGIN}, or (${LOGIN})`]) {
        const own = put(make(kind, "x", 1), path, text);
        // The code before the last update is code too.
        if (path.at(-1) === "code") continue;
        await save(own);
        const made = await file(WITHOUT);
        assert.ok(!made.includes("LEAK"), name);
        assert.ok((await file()).includes("LEAK"), `${name} with the sign-ins`);
        const before = await held(kind, "x");
        await restore(made);
        assert.deepEqual(await held(kind, "x"), before, `${name} stays here`);

        // Also when the file has a newer version, unless it is from another address.
        if (kind === "site" ? path[0] === "configUrl" : path[0] === "repoUrl") continue;
        await save(put(make(kind, "x", 2), path, text));
        const newer = await file(WITHOUT);
        await save(own);
        await restore(newer);
        const now = await held(kind, "x");
        assert.equal(now.source ?? now.code ?? now.script, "code 2", name);
        assert.equal(at(now, path), text, `${name} stays here in the newer one`);
      }
    }
    await save(make(kind, "x", 1));
  });
}

test("a repository's list goes along without a sign-in in it, and code is never changed", async () => {
  const code = `fetch("https://made-up.invalid/?key=in-the-code")`;
  await streams.saveStreamPlugin({ ...make("stream", "x", 1), code } as never);
  await streams.saveStreamRepoRecord({
    url: FROM,
    name: "R",
    entries: [{ id: "x", foreign: { manifestUrl: LOGIN } }],
  } as never);
  const made = await file(WITHOUT);
  assert.ok(!made.includes("LEAK"));
  const { plugins, repos } = JSON.parse(made).extras.extensions.stream;
  assert.equal(plugins.find((one: Row) => one.id === "x").code, code);
  assert.equal(repos[0].entries[0].id, "x");
});

const SECRET = "harbor.plugin.secret.v1.x.pw";
/** What is here after a restore of what `theirs` made, with `mine` typed in. */
async function join(kind: string, theirs: Row, mine: Row, more: Row = {}) {
  const { save, typed } = KINDS[kind];
  const stream = kind === "stream";
  const put = async ({ pw, ...typed }: Row) => {
    const all = stream ? typed : { ...typed, ...(pw && { pw }) };
    await save({
      ...make(kind, "x", 1, all),
      ...more,
      ...(stream && { secretKeys: pw ? ["pw"] : [] }),
    });
    if (stream) setSecret(SECRET, pw ?? null);
  };
  await put(theirs);
  const made = await file();
  await put(mine);
  await restore(made);
  const values = (await held(kind, "x"))[typed!];
  return { ...values, ...(stream && getSecret(SECRET) !== null && { pw: getSecret(SECRET) }) };
}

for (const kind of ["manga", "ebook", "stream", "site"]) {
  test(`${kind}: a password from the file joins only when nothing else typed here is different`, async () => {
    const pw = "theirs";
    for (const name of ["benutzer", "handle", "user", "wo", "x1"]) {
      assert.deepEqual(
        await join(kind, { [name]: "them", pw }, { [name]: "me" }),
        { [name]: "me" },
        name,
      );
      assert.deepEqual(
        await join(kind, { pw }, { [name]: "me" }),
        { [name]: "me" },
        `${name} only here`,
      );
      assert.deepEqual(
        await join(kind, { [name]: "me", pw }, { [name]: "me" }),
        { [name]: "me", pw },
        `${name} the same`,
      );
      assert.deepEqual(
        await join(kind, { [name]: "them", pw }, {}),
        { [name]: "them", pw },
        "nothing typed here",
      );
      assert.deepEqual(
        await join(kind, { [name]: "them", pw }, { pw: "mine" }),
        { pw: "mine" },
        "only a password here",
      );
    }
    // The same name on another server.
    const server = { benutzer: "me", ort: "https://b.invalid" };
    assert.deepEqual(await join(kind, { ...server, ort: "https://a.invalid", pw }, server), server);
    // A switch says nothing about who it is.
    const on = kind === "site" ? "true" : true;
    const off = kind === "site" ? "false" : false;
    assert.deepEqual(
      await join(kind, { benutzer: "me", dub: on, pw }, { benutzer: "me", dub: off }),
      { benutzer: "me", dub: off, pw },
    );
  });
}

test("a choice doesn't count where the extension says it is one, and else it does", async () => {
  const theirs = { handle: "me", quality: "1080", pw: "theirs" };
  const mine = { handle: "me", quality: "720" };
  const fields = [
    { key: "handle", type: "text" },
    { key: "quality", type: "select" },
  ];
  assert.deepEqual(await join("ebook", theirs, mine, { fields }), { ...mine, pw: "theirs" });
  assert.deepEqual(await join("stream", theirs, mine, { foreign: { manifestUrl: FROM, fields } }), {
    ...mine,
    pw: "theirs",
  });
  const settings = fields.map(({ key, type }) => ({
    key,
    kind: type === "text" ? "text" : "choice",
  }));
  assert.deepEqual(await join("site", theirs, mine, { config: { version: 1, settings } }), {
    ...mine,
    pw: "theirs",
  });
  for (const kind of ["manga", "stream"])
    assert.deepEqual(await join(kind, theirs, mine), mine, kind);
  // A name stays a name, whatever is said about the choice.
  assert.deepEqual(await join("ebook", { ...theirs, handle: "them" }, mine, { fields }), mine);
});

/** What the file without the sign-ins has for these texts, as the address and the name of one extension. */
async function without(icon: string, description = icon): Promise<Row> {
  await ebook.restoreEBookExtensions(
    [{ ...make("ebook", "x", 1), icon, description } as never],
    [],
  );
  const { plugins } = JSON.parse(await file(WITHOUT)).extras.extensions.ebook;
  const { icon: address, description: text } = plugins.find((one: Row) => one.id === "x");
  return { address, text };
}
const same = async (text: string) =>
  assert.deepEqual(await without(text), { address: text, text }, text);
const enc = encodeURIComponent;
const AT = "https://made-up.invalid/a.json";

test("a sign-in behind any name for one is cleaned", async () => {
  const names =
    "auth rdkey sig signature RDKEY rd_key rd-key apiKey x-auth-id authkey session_token tokenId " +
    "keyword_token authorization authenticate passkey client_secret secretValue userpass pass_phrase mypwd pwd2 url_sig X-Amz-Signature user %6Bey addonKey addonkey commonKey daemonKey adhocKey comPassword compassword KEYWORDToken authorKey pw PW userpw user_pw userPw pwHash pw2 jwt jwtToken my_jwt idJwt";
  for (const name of names.split(" ")) {
    const made = await without(`${AT}?v=2&${name}=LEAK&lang=en`);
    assert.equal(made.address, `${AT}?v=2&${name}=***&lang=en`);
    assert.equal(made.text, made.address);
  }
  assert.equal((await without(`${AT}?v=2;token=LEAK`)).address, `${AT}?v=2;token=***`);
});

test("an address inside an address is cleaned by the same rules", async () => {
  const logins = ["https://me:LEAK@b.invalid/?v=1", "https://b.invalid/?v=1&rdkey=LEAK"];
  logins.push("//me:LEAK@b.invalid/x", "me:LEAK@b.invalid", "/list?token=LEAK", "v=1&token=LEAK");
  for (const inner of logins) {
    const clean = inner.replace("me:LEAK", "***:***").replace("LEAK", "***");
    const one = await without(`${AT}?u=${enc(inner)}&v=2`);
    assert.equal(one.address, `${AT}?u=${enc(clean)}&v=2`);
    const two = await without(`${AT}?u=${enc(`${AT}?w=${enc(inner)}`)}`);
    assert.equal(two.address, `${AT}?u=${enc(`${AT}?w=${enc(clean)}`)}`);
    // Written over twice, in small letters, and in the path.
    for (const text of [`${AT}?u=${enc(enc(inner))}`, `${AT}?u=${enc(inner).toLowerCase()}`])
      assert.ok(!/leak/i.test(JSON.stringify(await without(text))), text);
  }
  for (const text of [
    `${AT}?u=https://me:LEAK@b.invalid/`,
    `${AT}?u=https://b.invalid/?token=LEAK`,
    `https://made-up.invalid/${enc("https://me:LEAK@b.invalid")}/a`,
    `https://made-up.invalid/https://me:LEAK@b.invalid/a`,
    `${AT}?u=${enc("https://me:LEAK@b.invalid")}%zz`,
  ])
    assert.ok(!JSON.stringify(await without(text)).includes("LEAK"), text);
  let deep = "https://me:LEAK@b.invalid/";
  for (let i = 0; i < 12; i++) {
    deep = `${AT}?u=${enc(deep)}`;
    assert.ok(!JSON.stringify(await without(deep)).includes("LEAK"), String(i));
  }
});

test("an address without https in front is cleaned too", async () => {
  for (const [text, clean] of [
    ["//me:LEAK@b.invalid/x", "//***:***@b.invalid/x"],
    ["//LEAK@b.invalid/x", "//***@b.invalid/x"],
    ["//b.invalid/x?token=LEAK", "//b.invalid/x?token=***"],
    ["me:LEAK@b.invalid", "***:***@b.invalid"],
    ["b.invalid/x?rdkey=LEAK", "b.invalid/x?rdkey=***"],
    ["https://b.invalid/x;token=LEAK;v=2/y", "https://b.invalid/x;token=***;v=2/y"],
  ])
    assert.deepEqual(await without(text), { address: clean, text: clean });
  for (const [text, clean] of [
    ["me:LE@AK@b.invalid:81/x", "***:***@b.invalid:81/x"],
    ["LEAK@b.invalid/x", "***@b.invalid/x"],
  ])
    assert.equal((await without(text, "")).address, clean);
  assert.equal(
    (await without("", "See rtsp://me:LEAK@b.invalid")).text,
    "See rtsp://***:***@b.invalid",
  );
});

test("an ordinary address and other text stay exactly as they are", async () => {
  for (const text of [
    `${AT}?v=2`,
    `${AT}?lang=en&page=1`,
    `${AT}?q=100%&t=12:30`,
    `${AT}?searchKeyword=a&search_keyWord=a&KEYWORD=a&authorName=me&authorid=3&donkeys=2`,
    `${AT}?pwa=1&upward=1&mapWidth=1&cropW=5&cropw=5&stepwise=1&popWindow=1`,
    `${AT}?keyword=abc&keywords=a&author=me&authorId=3&monkey=1&compass=1&passport=1`,
    `${AT}?q=%s&token=%s&key={query}&auth=\${id}&apikey=%7Bkey%7D`,
    `${AT}?u=${enc("https://b.invalid/?keyword={query}")}`,
    `${AT}?u=${enc("https://b.invalid/?v=2&lang=en")}`,
    `${AT}?u=https%3a%2f%2fb.invalid%2f`,
    `${AT}?mail=me%40b.invalid`,
    `${AT}?q=a+b%20c&empty=&flag#part?x=1`,
    "https://b.invalid:8080/@me/x",
    "//b.invalid/x?v=2",
    "me@b.invalid",
    "mailto:me@b.invalid",
    "icon.png",
    "data:image/svg+xml,<svg key=1 a='b:c@d'/>",
    " https://b.invalid/ ",
  ])
    await same(text);
  for (const text of [
    "Write to me@b.invalid, or: me@b.invalid/help",
    "Ratio 1:2@home",
    "What is new? token=yes",
    "https://b.invalid is by me@b.invalid",
  ])
    assert.equal((await without("", text)).text, text);
});
