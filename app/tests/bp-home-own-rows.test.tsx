import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";
import "./helpers/picker-dom.tsx";

// BUG 359: Home on the TV kept the add-on rows of the profile, or the add-ons, of before.
// BUG 360: a start without internet emptied Home, and it was never asked again.
const EXTRA = "/views/big-picture/use-bp-extra-rows.ts";
registerHooks({
  load: (url, context, next) => {
    let source = "";
    if (url.endsWith(EXTRA))
      source = "const none = { before: [], after: [] }; export const useBpExtraRows = () => none;";
    // Written in a way Node can't read by itself.
    else if (/\/media-server\/[\w-]+\.ts$/.test(url))
      source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText;
    return source ? { format: "module", shortCircuit: true, source } : next(url, context);
  },
});
globalThis.sessionStorage ??= window.sessionStorage;

let online = true;
const film = (id: string) => ({ id, type: "movie", name: id, poster: `https://a.example/${id}` });
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (!online) throw new TypeError("no internet");
  const who = url.hostname.split(".")[0];
  if (url.pathname === "/manifest.json")
    return Response.json({
      id: who,
      name: who,
      version: "1.0.0",
      types: ["movie"],
      resources: ["catalog"],
      catalogs: [{ type: "movie", id: "list", name: `Row of ${who}` }],
    });
  if (url.hostname === "v3-cinemeta.strem.io")
    return Response.json({ metas: Array.from({ length: 40 }, (_, n) => film(`tt10${n}`)) });
  if (url.pathname.includes("/catalog/"))
    return Response.json({ metas: Array.from({ length: 6 }, (_, n) => film(`${who}${n}`)) });
  return new Response("", { status: 404 });
}) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { installFromUrl, uninstallAddon, loadInstalled } = await import("../src/lib/addon-store.ts");
const { useBpCatalog } = await import("../src/views/big-picture/use-bp-catalog.ts");
const act = React.act;

let home!: ReturnType<typeof useBpCatalog>;
let profiles!: ReturnType<typeof useProfiles>;
const seen: string[][] = [];
function Home() {
  home = useBpCatalog();
  profiles = useProfiles();
  seen.push(rows());
  return null;
}
const rows = () => home.rows.map((r) => r.name).filter((name) => name.startsWith("Row of"));
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
async function until(what: () => boolean, ms = 4000) {
  for (let i = 0; i < ms / 20 && !what(); i++) await wait(20);
}

const person = (id: string, isPrimary: boolean) => ({
  id,
  name: id,
  color: "#111",
  avatar: null,
  passwordHash: null,
  createdAt: 1,
  isPrimary,
  shareStremioWith: null,
});
localStorage.setItem(
  PROFILES_KEY,
  JSON.stringify({ activeId: "ann", profiles: [person("ann", true), person("bo", false)] }),
);
const changed = () =>
  act(async () => void window.dispatchEvent(new Event("harbor:addons-changed")));

const root = createRoot(document.getElementById("root")!);
const show = (on: boolean) =>
  act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <AuthProvider>{on && <Home />}</AuthProvider>
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );

test.after(() => act(async () => root.unmount()));

test("a start without internet asks again by itself", async () => {
  online = false;
  await show(true);
  await until(() => home.failed);
  assert.equal(home.failed, true);
  online = true;
  await until(() => home.rows.length > 0);
  assert.ok(home.rows.length > 0);
  assert.equal(home.failed, false);
});

test("an add-on that comes or goes changes Home, also when Home was not open", async () => {
  await installFromUrl("https://ann.example/manifest.json");
  await changed();
  await until(() => rows().length > 0);
  assert.deepEqual(rows(), ["Row of ann"]);

  await show(false);
  await installFromUrl("https://second.example/manifest.json");
  await changed();
  await show(true);
  await until(() => rows().length === 2);
  assert.deepEqual(rows().sort(), ["Row of ann", "Row of second"]);

  await uninstallAddon(loadInstalled().find((a) => a.transportUrl.includes("second"))!.id);
  await changed();
  await until(() => rows().length === 1);
  assert.deepEqual(rows(), ["Row of ann"]);
});

test("without internet a changed add-on list takes nothing off the screen", async () => {
  const before = home.rows.length;
  online = false;
  await changed();
  await wait(300);
  assert.equal(home.rows.length, before);
  online = true;
  await act(async () => void window.dispatchEvent(new Event("online")));
  await wait(300);
  assert.deepEqual(rows(), ["Row of ann"]);
});

test("another profile never sees the add-on rows of the one before", async () => {
  seen.length = 0;
  await act(async () => void profiles.selectProfile("bo"));
  await until(() => home.rows.length > 0);
  await wait(200);
  assert.equal(profiles.activeId, "bo");
  assert.deepEqual(rows(), []);
  assert.deepEqual(seen.at(-1), []);
  assert.ok(home.rows.length > 0);
});
