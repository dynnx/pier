import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { RepoView } from "../src/lib/plugins/types.ts";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});

const { kindFor, addRepoAnyKind } = await import("../src/lib/plugins/index.ts");
const { heldList, sameListAddress } = await import("../src/lib/plugins/same-list.ts");
const { installCommunityAddon } = await import("../src/lib/addons-store/community-install.ts");
const { AddLinkDialog } = await import("../src/views/addons/studio/add-link.tsx");

const RAW = "https://raw.githubusercontent.com/yoru/repo";
const entry = (name: string, installed = false) => ({ id: name, name, installed });
const list = (url: string, names: string[], more: Partial<RepoView> = {}): RepoView =>
  ({
    kind: "manga",
    url,
    name: "Yoru's Repo",
    host: new URL(url).host,
    format: "harbor",
    entries: names.map((name) => entry(name)),
    installedCount: 0,
    updates: 0,
    checkedAt: 1,
    error: null,
    loading: false,
    foreign: null,
    ...more,
  }) as RepoView;

const internals = {
  invoke: async () => null,
  transformCallback: () => 1,
  unregisterCallback() {},
  metadata: {
    currentWindow: { label: "main" },
    currentWebview: { label: "main", windowLabel: "main" },
  },
};
let have: RepoView[] = [];
let did: string[] = [];
for (const kind of ["stream", "manga", "ebook"] as const)
  Object.assign(kindFor(kind), {
    load: async () => {},
    repos: () => have.filter((repo) => repo.kind === kind),
    plugins: () => [],
    addRepo: async (url: string) => {
      did.push(`add ${url}`);
      const made = list(url, ["One", "Two"], { kind });
      have = [...have, made];
      return made;
    },
    refreshRepo: async (url: string) => void did.push(`refresh ${url}`),
    removeRepo: async (url: string) => void did.push(`remove ${url}`),
    install: async (url: string, id: string) => void did.push(`install ${id} from ${url}`),
  });
const start = (...repos: RepoView[]) => {
  have = repos;
  did = [];
};

test("links of one file on GitHub are one address, whatever way they are written", () => {
  const same = [
    `${RAW}/HEAD/index.json`,
    `${RAW}/main/index.json`,
    `${RAW}/refs/heads/main/index.json`,
    `${RAW}//main//index.json`,
    `${RAW}/main/index.json?raw=true#top`,
    "https://github.com/yoru/repo/blob/main/index.json",
    "https://github.com/yoru/repo/raw/main/index.json",
    "https://github.com/yoru/repo/raw/refs/heads/main/index.json",
    "https://www.github.com/Yoru/Repo.git/blob/main/index.json",
  ];
  for (const one of same)
    for (const other of same) assert.ok(sameListAddress(one, other), `${one} and ${other}`);
  assert.ok(
    sameListAddress("https://github.com/yoru/repo/", `${RAW}/master/manifest.json`),
    "the page of a repository means the list at its top",
  );
  assert.ok(sameListAddress("https://Lists.test:443/a.json#x", "https://lists.test/a.json"));
  assert.ok(sameListAddress("https://lists.test/pier/", "https://lists.test/pier/manifest.json"));
});

test("another person, file, branch or address is another list", () => {
  const at = `${RAW}/main/index.json`;
  for (const other of [
    "https://raw.githubusercontent.com/somebody/repo/main/index.json",
    "https://raw.githubusercontent.com/yoru/repo2/main/index.json",
    `${RAW}/main/Index.json`,
    `${RAW}/main/anime/index.json`,
    `${RAW}/dev/index.json`,
    `${RAW}/refs/tags/main/index.json`,
    "https://yoru.github.io/repo/index.json",
    "https://lists.test/yoru/repo/main/index.json",
  ])
    assert.ok(!sameListAddress(at, other), other);
  assert.ok(!sameListAddress(`${RAW}/HEAD/index.json`, `${RAW}/dev/index.json`));
  assert.ok(!sameListAddress("https://lists.test/a.json?key=1", "https://lists.test/a.json?key=2"));
  assert.ok(!sameListAddress("https://lists.test/main/a.json", "https://lists.test/HEAD/a.json"));
  assert.ok(!sameListAddress("not a link", "also not"));
});

test("main and master are one list only when they answer the same", () => {
  const held = list(`${RAW}/master/index.json`, ["B", "A"]);
  const url = `${RAW}/main/index.json`;
  assert.equal(heldList([held], url), undefined);
  assert.equal(heldList([held], url, { name: "Yoru's Repo", names: ["A", "B"] }), held);
  assert.equal(heldList([held], url, { name: "Yoru's Repo", names: ["A", "C"] }), undefined);
  assert.equal(heldList([held], url, { name: "Another", names: ["A", "B"] }), undefined);
  const empty = list(`${RAW}/master/index.json`, []);
  assert.equal(heldList([empty], url, { name: "Yoru's Repo", names: [] }), undefined);
  const exact = list(url, ["A"]);
  const head = list(`${RAW}/HEAD/index.json`, ["A"]);
  assert.equal(heldList([head, exact], url), exact, "of two that are there, the very one");
});

const person = {
  id: "manga-one",
  name: "One",
  type: "manga-provider",
  version: "1.0.0",
  manifestURI: "https://lists.test/one.json",
  language: "typescript",
};
const web = (answers: Record<string, unknown>) => {
  globalThis.fetch = window.fetch = (async (what: string | URL | Request) => {
    const url = String(what instanceof Request ? what.url : what);
    return url in answers ? Response.json(answers[url]) : Response.json({}, { status: 404 });
  }) as typeof fetch;
};
const LIST = [person, { ...person, id: "manga-two", name: "Two" }];

/** The window with a link handed to it, as after pasting it and pressing Continue. */
async function paste(link: string, work: (text: () => string) => Promise<void>) {
  twoPeople("Pier");
  Object.assign(window, { __TAURI_INTERNALS__: internals });
  const close = await mount(
    <AddLinkDialog
      initialLink={link}
      onClose={() => did.push("close")}
      onStremio={() => did.push("stremio")}
      onAdded={(_, name) => did.push(`added ${name}`)}
      onList={(url) => did.push(`list ${url}`)}
      onHeld={(repo) => did.push(`open ${repo.kind}|${repo.url}`)}
    />,
  );
  await wait(80);
  try {
    await work(() => document.querySelector('[role="dialog"]')!.textContent!);
  } finally {
    await close();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
}
const button = (words: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (one) => one.textContent!.trim() === words,
  );
const press = (words: string) =>
  act(async () => {
    assert.ok(button(words), `no button ${words}`);
    button(words)!.click();
  });

test("the window says calmly that a list is there already, and opens that one", async () => {
  start(list(`${RAW}/HEAD/index.json`, ["One", "Two"]));
  web({ [`${RAW}/refs/heads/main/index.json`]: LIST });
  await paste(`${RAW}/refs/heads/main/index.json`, async (text) => {
    assert.match(text(), /You already have this list/);
    assert.match(text(), /Yoru's Repo/);
    assert.ok(document.querySelector('[role="dialog"] [role="status"]'));
    assert.ok(!document.querySelector('[role="dialog"] [role="alert"]'));
    assert.ok(document.querySelector('[role="dialog"] input'), "another link can be typed");
    assert.ok(!button("Add"));
    await press("Open the list");
  });
  assert.deepEqual(did, [`open manga|${RAW}/HEAD/index.json`]);
});

test("somebody else's list of the same name is still added as a new one", async () => {
  start(list(`${RAW}/HEAD/index.json`, ["One", "Two"]));
  const url = "https://raw.githubusercontent.com/fork/repo/main/index.json";
  web({ [url]: LIST });
  await paste(url, async (text) => {
    assert.doesNotMatch(text(), /You already have/);
    await press("Add");
    await wait(80);
  });
  assert.deepEqual(did, [`add ${url}`, `list ${url}`]);
});

test("a list of one add-on that isn't installed yet is still installed from the one held", async () => {
  start(list(`${RAW}/HEAD/index.json`, ["One"]));
  web({ [`${RAW}/main/index.json`]: [person] });
  await paste(`${RAW}/main/index.json`, async () => {
    await press("Add");
    await wait(80);
  });
  assert.deepEqual(did, [`install One from ${RAW}/HEAD/index.json`, "added One"]);
});

test("the other places a link can be pasted say which list it is and add nothing", async () => {
  start(list(`${RAW}/master/manifest.json`, ["One"]));
  web({});
  await assert.rejects(addRepoAnyKind("https://github.com/yoru/repo"), {
    code: "already-added",
    message: "Yoru's Repo",
  });
  assert.deepEqual(did, []);
  const { errorText } = await import("../src/views/settings/plugins-panel/copy.ts");
  const { PluginError } = await import("../src/lib/streams/plugins/types.ts");
  const t = (words: string, values?: Record<string, unknown>) =>
    words.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name]));
  assert.equal(
    errorText(t as never, new PluginError("already-added", "Yoru's Repo")),
    "You already have this list: Yoru's Repo",
  );
  assert.equal(errorText(t as never, new PluginError("already-added")), "Already added.");
});

test("one add-on from the community list uses the list that is there", async () => {
  start(list(`${RAW}/HEAD/index.json`, ["One", "Two"]));
  await installCommunityAddon({
    plugin: "manga",
    format: "harbor",
    address: `${RAW}/refs/heads/main/index.json`,
    entryId: "One",
    name: "One",
    kinds: ["manga"],
  } as never);
  assert.deepEqual(did, [
    `refresh ${RAW}/HEAD/index.json`,
    `install One from ${RAW}/HEAD/index.json`,
  ]);
});
