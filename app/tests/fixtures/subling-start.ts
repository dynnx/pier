import { mock } from "node:test";

// One start of the app: Subling's part of it, for subling-first-try-restart.test.ts.
const how = JSON.parse(process.argv[2]) as {
  items: [string, string][];
  login?: string;
  signOut?: boolean;
  offer?: object;
  answer: "yes" | "no" | "offline" | "never";
};
const items = new Map(how.items);
items.set(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "sam", profiles: [{ id: "sam", isPrimary: true }] }),
);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
Object.assign(globalThis, {
  document: { documentElement: {} },
  MutationObserver: class {
    observe() {}
  },
});
const host = await import("../../src/lib/subling/host");
const account = await import("../../src/lib/subling/account");
const session = await import("../../src/lib/cloud/session");
const secrets = await import("../../src/lib/secret-store");

const given: string[] = [];
const link = async ({ token }: { token: string }) => {
  given.push(token);
  if (how.answer === "never") await new Promise(() => {});
  if (how.answer === "offline") throw Object.assign(new Error("offline"), { offline: true });
  if (how.answer === "no") throw Object.assign(new Error("no"), { status: 401, badToken: true });
  await host.setSublingValues({ syncConfig: { token, login: "ann" }, syncState: {} });
};
host.installSublingHost();
type Bridge = { request(kind: string, frame: object, body: string): Promise<unknown> };
const page = { location: {}, document: {}, SL: { sync: { link } } };
void (window as unknown as { __sublingHost: Bridge }).__sublingHost.request(
  "engine",
  page,
  '{"op":"engine.ready"}',
);
mock.method(console, "warn", () => {});
mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
const settled = async () => {
  for (let i = 0; i < 80; i++) await new Promise((done) => setImmediate(done));
};
await secrets.loadSecrets();
account.followPierAccount(false, { shown: false });
if (how.login)
  session.signedIn({ login: how.login, name: null, picture: null }, `pier-${how.login}`);
if (how.signOut) session.signOutOfGitHub();
await settled();
if (how.offer) account.adoptSharedSubling(how.offer as never);
await settled();
mock.timers.tick(20_000);
await settled();
const { syncConfig } = (await host.sublingValues(["syncConfig"])) as {
  syncConfig?: { token?: string };
};
console.log(JSON.stringify({ items: [...items], given, token: syncConfig?.token ?? null }));
process.exit(0);
