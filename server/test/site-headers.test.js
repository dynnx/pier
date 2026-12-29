// The headers that come with a video are for the site it is on, and no other.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { mock, test } from "node:test";
import { createGuard } from "../src/guard.js";
import { createSource } from "../src/relay.js";
import { createUpstream, sharesHeaders } from "../src/upstream.js";
import { serve, site } from "./help.js";

const secrets = ["authorization", "cookie", "x-emby-token", "x-plex-token", "x-api-token", "anything"];
const given = (home) => ({
  Authorization: "Bearer secret", Cookie: "s=1", "X-Emby-Token": "t", "X-Plex-Token": "t", "x-api-token": "t", Anything: "t",
  "User-Agent": "Pier", "Accept-Language": "nl", Referer: `${home}/watch?token=t`, Origin: `${home}/?token=t`,
});

function full(sent, home, where) {
  assert.deepEqual(secrets.filter((name) => !(name in sent)), [], `${where} needs its sign-in`);
  assert.equal(sent.referer, `${home}/watch?token=t`, where);
}

function bare(sent, home, where) {
  assert.deepEqual(secrets.filter((name) => name in sent), [], `${where}: the sign-in went to another site`);
  assert.deepEqual([sent.referer, sent.origin], [`${home}/`, home], where);
  assert.deepEqual([sent["user-agent"], sent["accept-language"]], ["Pier", "nl"], where);
}

// Two sites need two names: at home, another port of the same name is still the same site.
const renamed = (one) => ({ ...one, url: one.url.replace("127.0.0.1", "localhost") });

/** Two sites. `first` sends /away/x to x on the other one, and /trip/x there and back again. */
async function two(t) {
  const seen = { first: [], second: [] };
  const make = (name, other, pages = {}) =>
    site(t, (request, response) => {
      const { pathname } = new URL(request.url, "http://x");
      seen[name].push([pathname, request.headers]);
      const to = /^\/(away|trip)\/(.*)$/.exec(pathname);
      if (to) return response.writeHead(302, { location: `${other()}/${to[1] === "trip" ? "away/" : ""}${to[2]}?key=k` }).end();
      const body = Buffer.from(pages[pathname]?.() ?? "0123456789".repeat(100));
      const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
      const [from, end] = range ? [Number(range[1]), Math.min(Number(range[2] || body.length), body.length - 1)] : [0, body.length - 1];
      response.writeHead(range ? 206 : 200, {
        "content-length": end - from + 1,
        "content-type": pathname.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "application/octet-stream",
        ...(range ? { "content-range": `bytes ${from}-${end}/${body.length}` } : {}),
      });
      response.end(body.subarray(from, end + 1));
    });
  let first;
  const second = renamed(await make("second", () => first.url));
  first = await make("first", () => second.url, {
    "/film.m3u8": () =>
      `#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="en",URI="${second.url}/subs.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="nl",URI="/home-subs.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900,SUBTITLES="s"\nlist.m3u8\n`,
    "/home-subs.m3u8": () => `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${second.url}/one.vtt\n#EXT-X-ENDLIST\n`,
    "/list.m3u8": () =>
      `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=AES-128,URI="${second.url}/the.key"\n#EXTINF:4,\n${second.url}/piece.ts\n#EXTINF:4,\nhome.ts\n#EXT-X-ENDLIST\n`,
  });
  const take = (name) => seen[name].splice(0);
  return { first, second, take, allow: [`127.0.0.1:${first.port}`, `localhost:${second.port}`] };
}

test("a file that moved to another site is asked for without what was given for the first", async (t) => {
  const { first, take, allow } = await two(t);
  const up = createUpstream(createGuard({ allow }));
  t.after(() => up.close());
  const source = createSource(up, `${first.url}/away/film`, given(first.url));
  for (const start of [0, 100]) {
    assert.equal((await source.read(start, 10)).toString(), "0123456789");
    for (const [path, sent] of take("first")) full(sent, first.url, path);
    const [[, sent], ...more] = take("second");
    assert.deepEqual(more, []);
    bare(sent, first.url, `from ${start}`);
    assert.equal(sent.range, `bytes=${start}-${start + 9}`);
  }
});

test("a new sign-in replaces the old one and nothing else", async (t) => {
  const { first } = await two(t);
  const source = createSource(null, `${first.url}/film`, { authorization: "old", referer: `${first.url}/a/b`, "user-agent": "Pier", "x-extra": "1" });
  source.renew({ authorization: "new", "user-agent": "Browser", referer: "https://other.example/" });
  assert.deepEqual(source.headersFor(`${first.url}/film`), { authorization: "new", referer: `${first.url}/a/b`, "user-agent": "Pier", "x-extra": "1" });
});

test("a file that went to another site and came back does not get the sign-in after all", async (t) => {
  const { first, take, allow } = await two(t);
  const up = createUpstream(createGuard({ allow }));
  t.after(() => up.close());
  const source = createSource(up, `${first.url}/trip/film`, given(first.url));
  for (const start of [0, 100]) {
    await source.read(start, 10);
    const [[asked, one], [last, two_]] = take("first");
    assert.deepEqual([asked, last], ["/trip/film", "/film"]);
    full(one, first.url, asked);
    assert.deepEqual(secrets.filter((name) => name in two_), [], "back at the first site");
  }
});

test("pieces and keys of a playlist on another site get no sign-in", async (t) => {
  const { first, take, allow } = await two(t);
  const s = await serve(t, { env: { HARBOR_ALLOW_HOSTS: allow.join(",") } });
  await s.enter();
  const { json } = await s.call("/api/media", { method: "POST", body: { url: `${first.url}/list.m3u8`, headers: given(first.url) } });
  const text = await (await s.call(json.src, { raw: true })).text();
  const links = [...text.matchAll(/URI="([^"]+)"/g)].map((m) => m[1]).concat(text.split("\n").filter((line) => line && !line.startsWith("#")));
  assert.equal(links.length, 3);
  take("first"), take("second");
  for (const link of links) assert.equal((await s.call(new URL(link, new URL(json.src, s.base)).pathname, { raw: true })).status, 200);
  const there = take("second");
  assert.deepEqual(there.map(([path]) => path).sort(), ["/piece.ts", "/the.key"]);
  for (const [path, sent] of there) bare(sent, first.url, path);
  const [[path, sent]] = take("first");
  full(sent, first.url, path);
});

test("subtitles on another site get no sign-in, also when nothing sends them on", async (t) => {
  const { first, take, allow } = await two(t);
  const s = await serve(t, { env: { HARBOR_ALLOW_HOSTS: allow.join(",") } });
  await s.enter();
  const { json } = await s.call("/api/media", { method: "POST", body: { url: `${first.url}/film.m3u8`, headers: given(first.url) } });
  const list = async (path) => (await s.call(path, { raw: true })).text();
  const at = (link) => new URL(link, new URL(json.src, s.base)).pathname;
  const [there, home] = [...(await list(json.src)).matchAll(/URI="([^"]+)"/g)].map((m) => at(m[1]));
  take("first"), take("second");
  await list(there);
  const piece = (await list(home)).split("\n").find((line) => line && !line.startsWith("#"));
  await list(new URL(piece, new URL(home, s.base)).pathname);
  const asked = take("second");
  assert.deepEqual(asked.map(([path]) => path), ["/subs.m3u8", "/one.vtt"]);
  for (const [path, sent] of asked) bare(sent, first.url, path);
  for (const [path, sent] of take("first")) full(sent, first.url, path);
});

test("a torrent file's address follows the same rule", async (t) => {
  const { first, take, allow } = await two(t);
  const s = await serve(t, { env: { HARBOR_ALLOW_HOSTS: allow.join(",") } });
  await s.enter();
  // What comes is no torrent, but it was asked for.
  await s.call("/api/torrents/add", { method: "POST", body: { direct: true, torrentUrl: `${first.url}/trip/a.torrent`, headers: given(first.url) } });
  const [[asked, one], [last, back]] = take("first");
  assert.deepEqual([asked, last], ["/trip/a.torrent", "/a.torrent"]);
  full(one, first.url, asked);
  const [[, there]] = take("second");
  assert.deepEqual(secrets.filter((name) => name in there), [], "at the other site");
  assert.deepEqual(secrets.filter((name) => name in back), [], "back at the first site");
});

test("what is sent along keeps its kind when a site moves it on", async (t) => {
  const seen = [];
  const there = renamed(await site(t, async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    seen.push([request.method, request.headers["content-type"], request.headers["x-api-token"], body]);
    response.end();
  }));
  const here = await site(t, (_, response) => response.writeHead(307, { location: there.url }).end());
  const up = createUpstream(createGuard({ allow: [`127.0.0.1:${here.port}`, `localhost:${there.port}`] }));
  t.after(() => up.close());
  await up.read(here.url, { method: "POST", body: Buffer.from("{}"), headers: { "Content-Type": "application/json", "x-api-token": "t" } });
  assert.deepEqual(seen, [["POST", "application/json", undefined, "{}"]]);
});

test("a server at home that sends on to another port of itself keeps its sign-in", async (t) => {
  const seen = [];
  const film = await site(t, (request, response) => (seen.push(request.headers), response.writeHead(206).end("0123456789")));
  const login = await site(t, (_, response) => response.writeHead(302, { location: `${film.url}/film` }).end());
  const up = createUpstream(createGuard({ allow: ["127.0.0.1"] }));
  t.after(() => up.close());
  const source = createSource(up, `${login.url}/film`, given(login.url));
  await source.read(0, 10);
  await source.read(10, 10);
  assert.equal(seen.length, 2);
  for (const sent of seen) full(sent, login.url, "the other port");
});

test("only a server at home may use another port", () => {
  const may = (from, to) => sharesHeaders(new URL(from), new URL(to));
  for (const home of ["nas", "192.168.1.2", "172.31.0.2", "100.100.1.2", "[fd00::2]", "jelly.local", "pc.tail1.ts.net",
    "[::1]", "[fe80::1]", "[febf::1]", "[fd12:3456::1]", "[::ffff:192.168.1.5]", "[::192.168.1.5]", "[::ffff:0:192.168.1.5]", "[64:ff9b::192.168.1.5]", "[2002:c0a8:105::1]", "nas.", "jelly.local."]) {
    assert.ok(may(`http://${home}:8096/f`, `https://${home}:8920/f`), home);
    assert.ok(may(`http://${home}:8096/f`, `http://${home}/f`), home);
    assert.ok(!may(`https://${home}:8920/f`, `http://${home}:8096/f`), `${home}, https to http`);
  }
  assert.ok(!may("http://nas:8096/f", "http://nas2:8096/f"));
  for (const away of ["jelly.example", "8.8.8.8", "172.32.0.2", "100.128.1.2", "[2001:db8::2]", "a.local.example",
    "[::ffff:8.8.8.8]", "[::8.8.8.8]", "[::ffff:0:8.8.8.8]", "[64:ff9b::8.8.8.8]", "[2002:808:808::1]", "[::2]", "jelly.example.", "a.local.example."])
    assert.ok(!may(`http://${away}:8096/f`, `https://${away}:8920/f`), away);
});

test("only a site that moves from http to https under its own name keeps what was given", async (t) => {
  // Ports 80 and 443 can't be had here, so the answers are made up where a connection would open.
  let moves = {};
  let asked = [];
  const answer = (url, { headers }) => {
    const to = moves[url.href];
    asked.push([url.href, secrets.every((name) => name in headers) ? "full" : secrets.some((name) => name in headers) ? "some" : "none"]);
    const response = Object.assign(Readable.from([Buffer.from("0123456789")]), {
      statusCode: to ? 302 : 206, headers: to ? { location: to } : {}, setTimeout() {},
    });
    const request = Object.assign(new EventEmitter(), { end: () => setImmediate(() => request.emit("response", response)), destroy() {} });
    return request;
  };
  for (const lib of [http, https]) mock.method(lib, "request", answer);
  t.after(() => mock.restoreAll());
  const up = createUpstream(createGuard());
  t.after(() => up.close());
  const cases = [
    ["http to https, same name", ["http://jelly.example/film", "https://jelly.example/film"], ["full", "full"], true],
    ["ports written out", ["http://jelly.example:80/film", "https://jelly.example:443/film"], ["full", "full"], true],
    ["https to http", ["https://jelly.example/film", "http://jelly.example/film"], ["full", "none"], true],
    ["from port 8096", ["http://jelly.example:8096/film", "https://jelly.example/film"], ["full", "none"], true],
    ["to port 8920", ["http://jelly.example/film", "https://jelly.example:8920/film"], ["full", "none"], true],
    ["another name", ["http://jelly.example/film", "https://www.jelly.example/film"], ["full", "none"], true],
    ["another site in between", ["http://jelly.example/film", "https://other.example/film", "https://jelly.example/end"], ["full", "none", "none"], false],
    ["to https and back", ["http://jelly.example/film", "https://jelly.example/film", "http://jelly.example/end"], ["full", "full", "none"], false],
  ];
  for (const [name, hops, sent, straight] of cases) {
    moves = Object.fromEntries(hops.slice(0, -1).map((from, i) => [new URL(from).href, hops[i + 1]]));
    const all = hops.map((url, i) => [new URL(url).href, sent[i]]);
    const source = createSource(up, hops[0], given("http://jelly.example"));
    asked = [];
    await source.read(0, 10);
    assert.deepEqual(asked, all, name);
    // The next part goes straight to the end, unless that would give back what was dropped.
    asked = [];
    await source.read(10, 10);
    assert.deepEqual(asked, straight ? all.slice(-1) : all, `${name}, next part`);
  }
  // A piece that a playlist names itself.
  const source = createSource(up, "http://jelly.example/list.m3u8", given("http://jelly.example"));
  assert.equal(source.headersFor("https://jelly.example/piece.ts")["X-Emby-Token"], "t");
  assert.equal(source.headersFor("https://jelly.example:8920/piece.ts")["X-Emby-Token"], undefined);
});
