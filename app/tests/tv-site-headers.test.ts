import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const names = (text: string) => [...text.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort();

// android-tv/formal/SignInCheck.kt and server/test/site-headers.test.js try the rules themselves.
test("Google TV, Pier Server and Pier's relay leave the same headers on when a video goes to another site", () => {
  const relay = /fn safe_cross_origin_header[\s\S]*?matches!\(([\s\S]*?)\n    \)/.exec(
    read("src-tauri/src/http_redirect.rs"),
  );
  const tv = /val HARMLESS = setOf\((.*)\)/.exec(read("android-tv/java/SiteHttp.kt"));
  const server = /export const HARMLESS = new Set\(\[(.*)\]\)/.exec(read("../server/src/upstream.js"));
  assert.ok(relay && tv && server);
  assert.deepEqual(names(server[1]), names(relay[1]));
  assert.deepEqual(names(tv[1]), names(relay[1]));
});

test("every request of the Google TV player goes by those rules", () => {
  const player = read("android-tv/java/HarborPlayer.kt");
  assert.match(player, /DefaultDataSource\.Factory\(activity, SiteDataSource\.Factory\(site\)\)/);
  assert.doesNotMatch(player, /DefaultHttpDataSource|setDefaultRequestProperties/);
});
