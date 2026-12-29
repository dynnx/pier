import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("stream proxy and prebuffer use the playback redirect policy", () => {
  const source = readFileSync(new URL("../src-tauri/src/stream_proxy.rs", import.meta.url), "utf8");
  assert.equal((source.match(/redirect\(reqwest::redirect::Policy::none\(\)\)/g) ?? []).length, 2);
  // Everything goes out through the opener of the video, which looks at the whole way (BUG 668).
  assert.match(source, /let upstream = opener\.send\(req\)\.await/);
  assert.match(source, /stream_guard::send\(&opener, ranged\(upstream_url\), patient\)/);
  assert.match(source, /\.no_proxy\(\)/);
  assert.doesNotMatch(source.split("#[cfg(test)]")[0], /\.send\(\s*\)|\.execute\(/);
  assert.doesNotMatch(source, /http_redirect::send_get\(/);
  // What it sends through asks again when a site can't be reached, by the same policy.
  const guard = readFileSync(new URL("../src-tauri/src/stream_guard.rs", import.meta.url), "utf8");
  assert.match(guard, /return opener\.send\(request\)\.await/);
  assert.match(guard, /match opener\.send\(again\)\.await/);
  assert.doesNotMatch(guard, /\.send\(\)|\bsend_get\(/);
  const [way] = readFileSync(
    new URL("../src-tauri/src/home_way.rs", import.meta.url),
    "utf8",
  ).split("#[cfg(test)]");
  assert.match(way, /return send_get_playback\(&self\.client, request, &self\.origin\)/);
  assert.match(
    way,
    /send_for_playback_watched\(&self\.client, request, &self\.origin, self\.named, &watch\)/,
  );
  assert.doesNotMatch(way, /\.send\(\s*\)|\.execute\(|\bsend_get\(/);
});

test("native plugin fetch strips unknown credential names at origin changes", () => {
  const source = readFileSync(new URL("../src-tauri/src/http_fetch.rs", import.meta.url), "utf8");
  assert.match(
    source,
    /if cross_origin \{\s*subtitle_credential = None;\s*headers.retain\(\|\(name, _\)\| crate::http_redirect::safe_cross_origin_header\(name\)\);/,
  );
});
