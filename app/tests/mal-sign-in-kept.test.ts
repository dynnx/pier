import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 412: a passing network fault at the start signed the person out of MyAnimeList.
type Answer = () => Response | Promise<Response>;
let me: Answer;
let renew: Answer;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  return url.includes("/users/@me") ? me() : renew();
}) as typeof fetch;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });

const { getSession, setSession, resetForProfile } = await import("../src/lib/mal/session");
const { validateMalSession } = await import("../src/lib/mal/validate");

const status = (code: number) => () => new Response("{}", { status: code });
const offline = () => Promise.reject(new TypeError("fetch failed"));
const session = (name: string) => ({
  accessToken: `access-${name}`,
  refreshToken: `refresh-${name}`,
  createdAt: 1,
  expiresAt: 9e15,
  userName: name,
});
const open = (activeId: string) => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
  resetForProfile();
};
test.beforeEach(() => {
  localStorage.clear();
  open("p1");
  setSession(session("anna"));
});

test("MyAnimeList out of reach at the start: still signed in", async () => {
  me = offline;
  await validateMalSession();
  assert.equal(getSession()?.userName, "anna");
});

for (const [name, answer] of [
  ["busy", status(429)],
  ["broken", status(503)],
  ["out of reach", offline],
] as const)
  test(`an expired sign-in stays when the renewal finds the server ${name}`, async () => {
    me = status(401);
    renew = answer;
    await validateMalSession();
    assert.equal(getSession()?.userName, "anna");
  });

test("a renewed sign-in is kept, a refused one ends", async () => {
  me = status(401);
  renew = () =>
    Response.json({ access_token: "new", refresh_token: "newer", expires_in: 60 * 60 * 24 });
  await validateMalSession();
  assert.equal(getSession()?.accessToken, "new");
  renew = status(400);
  await validateMalSession();
  assert.equal(getSession(), null);
});

test("a switch of profile during the check leaves the other one signed in", async () => {
  open("p2");
  setSession(session("ben"));
  open("p1");
  me = () => {
    open("p2");
    return new Response("{}", { status: 401 });
  };
  renew = status(400);
  await validateMalSession();
  assert.equal(getSession()?.userName, "ben");
  open("p1");
  assert.equal(getSession()?.userName, "anna");
});
