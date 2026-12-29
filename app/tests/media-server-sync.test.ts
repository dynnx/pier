import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type Item = { connectionId: string; libraryId: string; id: string; kind: string };
type Connection = { id: string; profileId: string; provider: string; [key: string]: unknown };

/** The sync itself, with a store in memory and made-up servers. */
function begin(servers: Record<string, () => Record<string, string[]>>) {
  let items: Item[] = [];
  let connections: Connection[] = Object.keys(servers).map((id) => ({
    id,
    profileId: "me",
    provider: "plex",
    name: id,
    origin: id,
  }));
  let onPage = () => {};
  class Adapter {
    async libraries({ id }: Connection) {
      return Object.keys(servers[id]()).map((name) => ({
        id: name,
        connectionId: id,
        name,
        enabled: true,
      }));
    }
    async synchronize({ id }: Connection, library: { id: string }) {
      const films = servers[id]()[library.id];
      onPage();
      return {
        items: films.map((film) => ({
          connectionId: id,
          libraryId: library.id,
          id: film,
          kind: "movie",
          identity: {},
          versions: [],
        })),
        processed: films.length,
        total: films.length,
      };
    }
  }
  const mocks: Record<string, unknown> = {
    "./jellyfin-emby": { JellyfinEmbyAdapter: Adapter },
    "./plex": { PlexAdapter: Adapter },
    "./selectors": { groupMediaServerTitles: () => [] },
    "./index-store": {
      mediaServerItems: async (id: string) => items.filter((item) => item.connectionId === id),
      putMediaServerItems: async (more: Item[], gone: string[] = [], id?: string) => {
        const same = (a: Item, b: Item) => a.id === b.id && a.connectionId === b.connectionId;
        items = items.filter(
          (item) =>
            !more.some((one) => same(one, item)) &&
            !(item.connectionId === id && gone.includes(item.id)),
        );
        items.push(...more);
      },
      putMediaServerSyncSummary: async () => {},
      removeMediaServerItems: async (id: string) => {
        items = items.filter((item) => item.connectionId !== id);
      },
    },
    "./connections": {
      mediaServerConnections: () => connections,
      updateMediaServerConnection: (id: string, patch: object) => {
        connections = connections.map((one) => (one.id === id ? { ...one, ...patch } : one));
      },
    },
  };
  const output = ts.transpileModule(readFileSync("src/lib/media-server/sync.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", output)(
    (name: string) => {
      assert.ok(name in mocks, `unexpected import ${name}`);
      return mocks[name];
    },
    module,
    module.exports,
  );
  const lib = module.exports;
  return {
    sync: (id: string) => lib.synchronizeMediaServer(connections.find((one) => one.id === id)),
    syncAll: () => lib.synchronizeMediaServers(connections),
    films: () => items.map((item) => item.id).sort(),
    result: (id: string) => connections.find((one) => one.id === id)!.lastSyncResult as any,
    duringPage: (run: () => void) => (onPage = run),
    remove: (id: string) => {
      items = items.filter((item) => item.connectionId !== id);
      connections = connections.filter((one) => one.id !== id);
    },
  };
}

test("a library made on the server later is read too", async () => {
  const home: Record<string, string[]> = { films: ["one"] };
  const at = begin({ home: () => home });
  await at.sync("home");
  home.kids = ["two"];
  await at.sync("home");
  assert.deepEqual(at.films(), ["one", "two"]);
});

test("the films of a library that is gone from the server go too", async () => {
  let home: Record<string, string[]> = { films: ["one"], kids: ["two"] };
  const at = begin({ home: () => home });
  await at.sync("home");
  home = { films: ["one"] };
  await at.sync("home");
  assert.deepEqual(at.films(), ["one"]);
  // A server that lists nothing at all is not ready yet.
  home = {};
  await at.sync("home");
  assert.deepEqual(at.films(), ["one"]);
});

test("a server that is off doesn't keep the others from being read", async () => {
  const at = begin({
    off: () => {
      throw new Error("no answer");
    },
    home: () => ({ films: ["one"] }),
  });
  await at.syncAll();
  assert.deepEqual(at.films(), ["one"]);
  assert.equal(at.result("off").ok, false);
  assert.equal(at.result("off").message, "no answer");
  assert.equal(at.result("home").ok, true);
});

test("a server removed while it is read leaves nothing behind", async () => {
  const at = begin({ home: () => ({ films: ["one"], kids: ["two"] }) });
  at.duringPage(() => at.remove("home"));
  await at.sync("home");
  assert.deepEqual(at.films(), []);
});
