import assert from "node:assert/strict";
import test from "node:test";

const events = Object.assign(new EventTarget(), { location: { hostname: "app.test" } });
(globalThis as { window?: unknown }).window = events;
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

const { installFromUrl, uninstallAddon } = await import("../src/lib/addon-store");
const { writeStremioSession } = await import("../src/lib/stremio-session");

const address = (id: string) => `https://${id}.example/manifest.json`;
const row = (id: string) => ({ transportUrl: address(id), manifest: { id, name: id } });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const settle = () => new Promise((done) => setTimeout(done, 60));

/** An account with a, b and c, and a Stremio that can be out of reach. */
function pretendStremio(key: string) {
  store.clear();
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "me", profiles: [{ id: "me", isPrimary: true }] }),
  );
  writeStremioSession("me", JSON.stringify({ authKey: key, user: { _id: "u" } }));
  const s = { rows: ["a", "b", "c"].map(row), away: false };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/addonCollectionGet"))
      return s.away ? answer({}, 503) : answer({ result: { addons: s.rows } });
    if (url.endsWith("/addonCollectionSet")) {
      s.rows = JSON.parse(String(init?.body)).addons;
      return answer({ result: { success: true } });
    }
    const id = new URL(url).hostname.split(".")[0];
    return answer({ id, name: id, version: "1.0.0", resources: [], types: [] });
  }) as typeof fetch;
  return s;
}
const back = async (s: { away: boolean }) => {
  s.away = false;
  events.dispatchEvent(new Event("online"));
  await settle();
};
const ids = (s: { rows: Array<{ manifest: { id: string } }> }) => s.rows.map((r) => r.manifest.id);

// Both ways an add-on comes back: another device says so, or the person adds it here.
for (const fromSync of [true, false]) {
  const how = fromSync ? "on another device" : "here";

  test(`replaced while out of reach, the old one put back ${how}: both stay`, async () => {
    const s = pretendStremio(`replaced-${how}`);
    await installFromUrl(address("b"));
    s.away = true;
    await installFromUrl(address("b2"), { replaceUrl: address("b") });
    await installFromUrl(address("b"), { fromSync, newInstance: true });
    await back(s);
    assert.deepEqual(ids(s).sort(), ["a", "b", "b2", "c"]);
  });

  test(`replaced, that one taken off too, the old one put back ${how}: it stays`, async () => {
    const s = pretendStremio(`replaced-off-${how}`);
    await installFromUrl(address("b"));
    s.away = true;
    await installFromUrl(address("b2"), { replaceUrl: address("b") });
    await uninstallAddon("b2", address("b2"));
    await installFromUrl(address("b"), { fromSync, newInstance: true });
    await back(s);
    assert.deepEqual(ids(s).sort(), ["a", "b", "c"]);
  });

  test(`taken off while out of reach and put back ${how}: it stays`, async () => {
    const s = pretendStremio(`off-${how}`);
    await installFromUrl(address("b"));
    s.away = true;
    await uninstallAddon("b", address("b"));
    await installFromUrl(address("b"), { fromSync });
    await back(s);
    assert.deepEqual(ids(s).sort(), ["a", "b", "c"]);
  });
}
