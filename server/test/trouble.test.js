// What happens when the disk is full, a line is slow, or a second server starts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openAuth } from "../src/auth.js";
import { createGuard } from "../src/guard.js";
import { openFolder } from "../src/static.js";
import { openStore } from "../src/store.js";
import { createUpstream, forOtherSite } from "../src/upstream.js";
import { connect, folder, PASSWORD, serve, site } from "./help.js";

const quiet = { log() {}, warn() {}, error() {} };
// A folder without the right to write stands in for a full disk. Windows and root don't mind it.
const skip = process.platform === "win32" || process.getuid?.() === 0;

/** Nothing can be written in `path` until the function it gives back is called. */
async function full(t, path) {
  await chmod(path, 0o500);
  const free = () => chmod(path, 0o700);
  t.after(() => free().catch(() => {}));
  return free;
}

test("the same text again is only saved once the first one is", { skip }, async (t) => {
  const data = await folder(t);
  const store = await openStore(data, { log: quiet });
  await full(t, join(data, "store"));
  const both = await Promise.allSettled([store.write("k", "one", 0), store.write("k", "one", 0)]);
  assert.deepEqual(both.map((r) => r.status), ["rejected", "rejected"]);
});

test("signing in works on a full disk, and is saved later", { skip }, async (t) => {
  const data = await folder(t);
  const auth = await openAuth(data, { log: quiet, again: 100 });
  await auth.setup("1", auth.setupCode, PASSWORD);
  const free = await full(t, data);
  const token = await auth.login("1", PASSWORD);
  assert.ok(auth.session(token));
  await free();
  for (let i = 0; i < 50 && !(await openAuth(data, { log: quiet })).session(token); i += 1) await wait(50);
  assert.ok((await openAuth(data, { log: quiet })).session(token));
  await auth.settle();
});

test("a new password that could not be saved does not count", { skip }, async (t) => {
  const data = await folder(t);
  const auth = await openAuth(data, { log: quiet });
  const token = await auth.setup("1", auth.setupCode, PASSWORD);
  const free = await full(t, data);
  await assert.rejects(auth.changePassword("1", PASSWORD, "another long password"));
  assert.ok(auth.session(token), "still signed in");
  assert.ok(await auth.login("1", PASSWORD));
  await free();
  await auth.settle();
});

test("a sign-in with the old password does not slip in while it is changed", async (t) => {
  const data = await folder(t);
  const auth = await openAuth(data, { log: quiet });
  await auth.setup("1", auth.setupCode, PASSWORD);
  let done = false;
  const change = auth.changePassword("1", PASSWORD, "another long password").finally(() => (done = true));
  const old = [];
  while (!done) {
    old.push(auth.login("1", PASSWORD).then((token) => token, () => null));
    await wait(5);
  }
  await change;
  for (const token of (await Promise.all(old)).filter(Boolean)) assert.equal(auth.session(token), null);
  await auth.settle();
});

test("a server that could not save its first password can still be claimed", { skip }, async (t) => {
  const data = await folder(t);
  const auth = await openAuth(data, { log: quiet });
  const free = await full(t, data);
  await assert.rejects(auth.setup("1", auth.setupCode, PASSWORD));
  assert.equal(auth.needsSetup, true);
  await free();
  assert.ok(await auth.setup("1", auth.setupCode, PASSWORD));
  await auth.settle();
});

test("signing everybody out ends open pages on a full disk too, and holds after a restart", { skip }, async (t) => {
  const data = await folder(t);
  const s = await serve(t, { data });
  const cookie = await s.enter();
  const { ticket } = (await s.call("/api/state")).json;
  const { ws } = await connect(s, { cookie, ticket });
  const closed = new Promise((resolve) => ws.once("close", resolve));
  const free = await full(t, data);
  assert.equal((await s.call("/api/logout-all", { method: "POST", body: {} })).status, 500);
  assert.equal(await closed, 4401);
  await free();
  await s.app.close();
  assert.deepEqual(JSON.parse(await readFile(join(data, "auth.json"), "utf8")).sessions, {});
});

test("the server starts on a full disk", { skip }, async (t) => {
  const data = await folder(t);
  const first = await serve(t, { data });
  await first.enter();
  await first.app.close();
  // An update that is done, which starting wants to note.
  await writeFile(join(data, "updates.json"), JSON.stringify({ requested: { version: "0.0.1", tag: "v0.0.1" } }));
  const free = await full(t, data);
  try {
    const s = await serve(t, { data });
    await s.enter();
    assert.equal((await s.call("/api/state")).status, 200);
  } finally {
    // The folder can only be cleared once it may be written again.
    await free();
  }
});

test("the first call of the day renews the cookie, whichever call it is", async (t) => {
  const data = await folder(t);
  const first = await serve(t, { data });
  const cookie = await first.enter();
  await first.app.close();
  const path = join(data, "auth.json");
  const saved = JSON.parse(await readFile(path, "utf8"));
  for (const one of Object.values(saved.sessions)) one.until -= 3 * 86_400_000;
  await writeFile(path, JSON.stringify(saved));
  const s = await serve(t, { data });
  const answer = await fetch(`${s.base}/api/session`, { headers: { cookie } });
  assert.equal((await answer.json()).state, "in");
  assert.match(answer.headers.get("set-cookie") ?? "", /Max-Age=[1-9]/);
  assert.equal((await fetch(`${s.base}/api/session`, { headers: { cookie } })).headers.get("set-cookie"), null);
  await s.app.close();
});

test("a second start on a used port says so and touches nothing", async (t) => {
  const data = await folder(t);
  await mkdir(join(data, "tmp"));
  await writeFile(join(data, "tmp", "piece.ts"), "playing");
  const taken = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => taken.once("listening", resolve));
  t.after(() => taken.close());
  const main = fileURLToPath(new URL("../src/main.js", import.meta.url));
  const child = spawn(process.execPath, [main], {
    env: { PATH: process.env.PATH, HARBOR_DATA: data, HARBOR_HOST: "127.0.0.1", HARBOR_PORT: String(taken.address().port), HARBOR_UPDATE_CHECK: "0" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let text = "";
  child.stderr.on("data", (chunk) => (text += chunk));
  const code = await new Promise((resolve) => child.once("close", resolve));
  assert.equal(code, 1);
  assert.ok(text.includes(String(taken.address().port)) && !text.includes("    at "), text);
  assert.deepEqual(await readdir(join(data, "tmp")), ["piece.ts"]);
});

test("a second start on another port does not share the data folder", async (t) => {
  const data = await folder(t);
  // The mark of a running server is a socket. Where none may be made (a sandbox), servers start without it.
  const mark = net.createServer().listen(process.platform === "win32" ? "\\\\.\\pipe\\pier-test-mark" : join(data, "m"));
  const refused = await once(mark, "listening").then(() => null, (error) => error.code);
  mark.close();
  if (refused) return t.skip(`no socket can be made here: ${refused}`);
  const main = fileURLToPath(new URL("../src/main.js", import.meta.url));
  const start = () => {
    const child = spawn(process.execPath, [main], {
      env: { ...process.env, HARBOR_DATA: data, HARBOR_HOST: "127.0.0.1", HARBOR_PORT: "0", HARBOR_UPDATE_CHECK: "0", HARBOR_ANNOUNCE: "0", HARBOR_CAST_DISCOVERY: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.text = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (child.text += chunk));
    child.over = new Promise((resolve) => child.once("close", resolve));
    t.after(() => child.kill("SIGKILL"));
    return child;
  };
  const running = async (child) => {
    for (let i = 0; i < 300 && !child.text.includes("is running."); i += 1) await wait(50);
    assert.match(child.text, /is running\./);
  };
  const first = start();
  await running(first);
  await writeFile(join(data, "tmp", "piece.ts"), "playing");
  const second = start();
  assert.equal(await Promise.race([second.over, wait(20_000, "still running", { ref: false })]), 1);
  assert.ok(second.text.includes(data) && !second.text.includes("    at "), second.text);
  assert.deepEqual(await readdir(join(data, "tmp")), ["piece.ts"]);
  // A server that crashed leaves nothing in the way.
  first.kill("SIGKILL");
  await first.over;
  await running(start());
});

test("phones that send nothing don't keep the others out", async (t) => {
  const s = await serve(t);
  const slow = Array.from({ length: 30 }, () =>
    http.request(`${s.base}/remote/v1/pair/start`, { method: "POST", headers: { "content-type": "application/json", "content-length": "50" } }),
  );
  t.after(() => slow.forEach((r) => r.destroy()));
  for (const r of slow) {
    r.on("error", () => {});
    r.write("{");
  }
  await wait(300);
  const answer = await new Promise((resolve, reject) => {
    const body = "[]";
    const r = http.request(`${s.base}/remote/v1/pair/start`, { method: "POST", headers: { "content-type": "application/json", "content-length": body.length } }, (a) => resolve(a.statusCode));
    r.on("error", reject);
    r.end(body);
  });
  assert.equal(answer, 400);
});

test("a paused viewer keeps the video, a silent site does not", async (t) => {
  const other = await site(t, (request, response) => {
    response.writeHead(200);
    if (request.url === "/silent") return response.write("a");
    response.end(Buffer.alloc(12 * 1024 * 1024, 1));
  });
  const up = createUpstream(createGuard({ allow: [`127.0.0.1:${other.port}`] }));
  t.after(() => up.close());
  const film = await up.open(`${other.url}/film`, { raw: true, idle: 200 });
  await wait(900);
  let got = 0;
  for await (const chunk of film.stream) got += chunk.length;
  assert.equal(got, 12 * 1024 * 1024);
  const silent = await up.open(`${other.url}/silent`, { raw: true, idle: 200 });
  await assert.rejects(async () => {
    for await (const _ of silent.stream);
  });
});

test("a media server's sign-in does not follow to another site", () => {
  const given = { "X-Emby-Token": "a", "x-plex-token": "b", "X-Emby-Authorization": "c", "X-MediaBrowser-Token": "d", Authorization: "e", Range: "bytes=0-" };
  assert.deepEqual(forOtherSite(given, "https://other.example/"), { Range: "bytes=0-" });
});

test("no kind of sign-in the app sends follows a redirect to another site", async (t) => {
  const seen = [];
  const other = await site(t, (request, response) => {
    seen.push(request.headers);
    response.end("there");
  });
  // It has another name: one server at home may use two ports (BUG 43 B).
  const there = `localhost:${other.port}`;
  const here = await site(t, (request, response) => {
    if (request.url === "/stay") return response.writeHead(302, { location: "/end" }).end();
    if (request.url === "/end") seen.push(request.headers);
    else response.writeHead(302, { location: `http://${there}/end` });
    response.end();
  });
  const up = createUpstream(createGuard({ allow: [`127.0.0.1:${here.port}`, there] }));
  t.after(() => up.close());
  const names = ["authorization", "x-api-key", "apikey", "api-key", "x-auth-token", "x-access-token", "x-refresh-token", "x-plex-token", "x-apisports-key"];
  const headers = { ...Object.fromEntries(names.map((name) => [name, "secret"])), "x-return-tokens": "true", "accept-language": "nl" };
  await up.read(`${here.url}/go`, { headers });
  await up.read(`${here.url}/stay`, { headers });
  const kept = (h) => names.filter((name) => name in h);
  assert.deepEqual(kept(seen[0]), []);
  assert.equal(seen[0]["x-return-tokens"], undefined);
  assert.equal(seen[0]["accept-language"], "nl");
  assert.deepEqual(kept(seen[1]), names);
});

test("a page file that could not be read once is read again", async (t) => {
  const root = await folder(t);
  const path = join(root, "a.js");
  await writeFile(path, "x".repeat(5000));
  const files = await openFolder(root);
  const get = async () => {
    const seen = {};
    const response = { writeHead: (status) => ((seen.status = status), response), end: () => {} };
    await files.serve({ headers: { "accept-encoding": "gzip" }, method: "GET" }, response, "/a.js");
    return seen.status;
  };
  await rm(path);
  await assert.rejects(get());
  await writeFile(path, "x".repeat(5000));
  assert.equal(await get(), 200);
});
