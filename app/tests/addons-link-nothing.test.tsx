import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import { LinkError, readAddonJson } from "../src/lib/addons-store/link-kind.ts";
import { readAddonLink } from "../src/lib/addons-store/read-link.ts";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});

const AT = "https://lists.test/marketplace.json";
const row = (type: string, n: number, more = {}) => ({
  id: `${type}-${n}`,
  name: `${type} ${n}`,
  type,
  version: "1.0.0",
  manifestURI: `https://lists.test/${type}/${n}.json`,
  language: "typescript",
  ...more,
});
const rows = (type: string, count: number) => Array.from({ length: count }, (_, n) => row(type, n));
/** The same make-up as the official marketplace on 2026-12-26. */
const MARKET = [...rows("plugin", 57), ...rows("custom-source", 11)];

const caught = async (work: () => unknown): Promise<LinkError> => {
  try {
    await work();
  } catch (error) {
    assert.ok(error instanceof LinkError, String(error));
    return error;
  }
  throw new Error("it should have failed");
};
const get = (answers: Record<string, unknown>) => {
  const read = async (url: string) => {
    if (!(url in answers)) throw new Error("no answer");
    return answers[url];
  };
  return { json: read, manifest: read };
};

test("a list Pier can use nothing of says what is in it, by kind", async () => {
  const error = await caught(() => readAddonJson(MARKET, AT));
  assert.equal(error.problem, "cannot-run");
  assert.deepEqual(error.unused, { family: "seanime", plugins: 57, sources: 11, other: 0 });
});

test("a mixed list keeps what can be used and counts the rest", () => {
  const found = readAddonJson([...MARKET, row("manga-provider", 1)], AT);
  assert.equal(found.entries.length, 1);
  assert.deepEqual(found.unused, { family: "seanime", plugins: 57, sources: 11, other: 0 });
  assert.equal(readAddonJson([row("manga-provider", 1)], AT).unused, undefined);
});

test("a list of lists adds up what its parts hold", async () => {
  const at = (n: number) => `https://lists.test/part${n}.json`;
  const all = { urls: [at(1), at(2)] };
  const none = await caught(() =>
    readAddonLink(AT, get({ [AT]: all, [at(1)]: rows("plugin", 2), [at(2)]: rows("plugin", 3) })),
  );
  assert.deepEqual(none.unused, { family: "seanime", plugins: 5, sources: 0, other: 0 });
  const some = await readAddonLink(
    AT,
    get({ [AT]: all, [at(1)]: rows("plugin", 2), [at(2)]: [row("manga-provider", 1)] }),
  );
  assert.equal(some.entries.length, 1);
  assert.equal(some.unused?.plugins, 2);
  const silent = await caught(() => readAddonLink(AT, get({ [AT]: all })));
  assert.equal(silent.problem, "no-answer", "lists that do not answer may hold anything");
});

test("the window says it calmly, keeps the field, and still shows a real error as one", async () => {
  twoPeople("Pier");
  const answers: Record<string, unknown> = {
    [AT]: MARKET,
    "https://lists.test/mixed.json": [...MARKET, row("manga-provider", 1)],
    "https://lists.test/other.json": { hello: "world" },
  };
  globalThis.fetch = window.fetch = (async (what: string | URL | Request) => {
    const url = String(what instanceof Request ? what.url : what);
    return url in answers
      ? Response.json(answers[url])
      : Response.json({}, { status: url.includes("lists.test") ? 500 : 404 });
  }) as typeof fetch;
  const { AddLinkDialog } = await import("../src/views/addons/studio/add-link.tsx");
  const close = await mount(
    <AddLinkDialog onClose={() => {}} onStremio={() => {}} onAdded={() => {}} onList={() => {}} />,
  );
  const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
  const text = () => document.querySelector('[role="dialog"]')!.textContent!;
  const look = async (link: string) => {
    await act(async () => {
      const input = field()!;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
        input,
        link,
      );
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find((one) => one.textContent === "Continue")!
        .click();
    });
    await wait(80);
  };

  await look(AT);
  assert.match(text(), /68/);
  assert.match(text(), /57/);
  assert.match(text(), /11/);
  assert.ok(document.querySelector('[role="dialog"] [role="status"]'), "it is told, not alarmed");
  assert.ok(!document.querySelector('[role="dialog"] [role="alert"]'));
  assert.equal(field()!.getAttribute("aria-invalid"), "false");
  assert.ok(document.activeElement === field(), "another link can be typed at once");

  await look("https://lists.test/other.json");
  assert.ok(document.querySelector('[role="dialog"] [role="alert"]'));
  await look("https://lists.test/gone.json");
  assert.ok(document.querySelector('[role="dialog"] [role="alert"]'));

  // Only the app itself can run plugins; set late, so that the requests above stay in this test.
  Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null } });
  await look("https://lists.test/mixed.json");
  assert.ok(!field(), "there is something to add");
  assert.match(text(), /1 of the 69/);
  await close();
});
