import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import net from "node:net";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { connect, folder, serve, site } from "./help.js";

test("calls to other sites go through for a signed-in page only", async (t) => {
  const seen = [];
  const other = await site(t, (request, response) => {
    let body = "";
    request.on("data", (c) => (body += c));
    request.on("end", () => {
      seen.push({ headers: request.headers, method: request.method, body });
      response.writeHead(201, { "content-encoding": "gzip", "set-cookie": "track=1", "x-kind": "test", "content-type": "application/json" });
      response.end(gzipSync('{"hello":"world"}'));
    });
  });
  const s = await serve(t, { env: { HARBOR_ALLOW_HOSTS: `127.0.0.1:${other.port}` } });
  const cookie = await s.enter();
  const { ticket } = (await s.call("/api/state")).json;

  await assert.rejects(connect(s, { cookie: "", ticket }), /401/);
  await assert.rejects(connect(s, { cookie, ticket: "wrong" }), /403/);
  await assert.rejects(connect(s, { cookie, ticket, origin: "https://evil.example" }), /403/);

  const { ws, ask } = await connect(s, { cookie, ticket });
  t.after(() => ws.terminate());
  const answer = await ask(
    { url: `${other.url}/x`, method: "POST", headers: { Cookie: "harbor_session=leak", "X-Harbor": "1", "Sec-Fetch-Site": "none", Authorization: "Bearer fake", "User-Agent": "Test", Referer: "https://a.example/" } },
    "the body",
  );
  assert.equal(answer.status, 201);
  assert.equal(answer.text, '{"hello":"world"}');
  assert.equal(answer.headers["x-kind"], "test");
  assert.equal(answer.headers["set-cookie"], undefined);
  assert.equal(answer.headers["content-encoding"], undefined);
  const { headers, method, body } = seen[0];
  assert.deepEqual([method, body, headers.authorization, headers["user-agent"], headers.referer], ["POST", "the body", "Bearer fake", "Test", "https://a.example/"]);
  for (const name of ["cookie", "x-harbor", "sec-fetch-site"]) assert.equal(headers[name], undefined, name);

  // GitHub's API answers 403 to a call that does not say who is asking.
  await ask({ url: `${other.url}/y`, headers: { Authorization: "Bearer fake" } });
  assert.equal(seen[1].headers["user-agent"], "Harbor");

  await assert.rejects(ask({ url: `http://127.0.0.1:${s.port}/api/state` }), /home network/);
  await assert.rejects(ask({ url: "file:///etc/passwd" }), /Only http/);
});

test("a change in one browser is told to the others, and sign out closes the socket", async (t) => {
  const s = await serve(t);
  const cookie = await s.enter();
  const { ticket } = (await s.call("/api/state")).json;
  const one = await connect(s, { cookie, ticket, page: "one" });
  const two = await connect(s, { cookie, ticket, page: "two" });
  const closed = Promise.all([one, two].map(({ ws }) => new Promise((resolve) => ws.once("close", resolve))));
  await s.call("/api/store", { method: "POST", body: { from: "one", writes: [{ name: "k", value: "v", base: 0 }] } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(one.changes.length, 0);
  assert.deepEqual([two.changes[0].name, two.changes[0].value], ["k", "v"]);
  await s.call("/api/logout", { method: "POST", body: {} });
  assert.deepEqual(await closed, [4401, 4401]);
});

test("an upgrade with an address that makes no sense is refused, and the server keeps going", async (t) => {
  const s = await serve(t);
  const answer = await new Promise((resolve, reject) => {
    const line = net.connect(s.port, "127.0.0.1", () =>
      line.write(`GET // HTTP/1.1\r\nHost: 127.0.0.1:${s.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`),
    );
    let got = "";
    line.on("data", (c) => (got += c));
    line.on("close", () => resolve(got));
    line.on("error", reject);
    t.after(() => line.destroy());
  });
  assert.match(answer, /^HTTP\/1\.1 400 /);
  assert.equal((await fetch(`${s.base}/health`)).status, 200);
});

test("a call cancelled while it waits for its turn is forgotten", async (t) => {
  const held = [];
  const other = await site(t, (request, response) => (request.url === "/slow" ? held.push(response) : response.end("quick")));
  const s = await serve(t, { env: { HARBOR_ALLOW_HOSTS: `127.0.0.1:${other.port}` } });
  const cookie = await s.enter();
  const { ticket } = (await s.call("/api/state")).json;
  const { ws, ask } = await connect(s, { cookie, ticket });
  t.after(() => ws.terminate());
  let closed = 0;
  ws.once("close", (code) => (closed = code));
  const slow = Array.from({ length: 64 }, () => ask({ url: `${other.url}/slow` }));
  while (held.length < 64) await new Promise((resolve) => setTimeout(resolve, 20));
  const send = (id) => {
    const head = Buffer.from(JSON.stringify({ id, url: `${other.url}/quick` }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(head.length);
    ws.send(Buffer.concat([length, head]));
  };
  send(900);
  ws.send(JSON.stringify({ t: "cancel", id: 900 }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (const response of held) response.end();
  await Promise.all(slow);
  // The number is free again. While the server still held the old call, it closed the page's line.
  const ended = new Promise((resolve) => ws.on("message", (data, binary) => !binary && JSON.parse(data).id === 900 && JSON.parse(data).t === "end" && resolve("answered")));
  send(900);
  assert.equal(await Promise.race([ended, new Promise((resolve) => ws.once("close", () => resolve("closed")))]), "answered");
  assert.equal(closed, 0);
});

test("a page that was asleep can ask whether the line still works", async (t) => {
  const s = await serve(t);
  const cookie = await s.enter();
  const { ticket } = (await s.call("/api/state")).json;
  const { ws } = await connect(s, { cookie, ticket });
  t.after(() => ws.terminate());
  const answer = new Promise((resolve) => ws.on("message", (data) => JSON.parse(data).t === "pong" && resolve(true)));
  ws.send('{"t":"ping"}');
  assert.equal(await answer, true);
});

test("a tab that is still open on another version hears that it has to start again", async (t) => {
  const data = await folder(t);
  const first = await serve(t, { data });
  const cookie = await first.enter();
  const before = (await first.call("/api/state")).json.ticket;
  await first.close();
  const told = async (server, ticket) => {
    const page = await connect(server, { cookie, ticket });
    t.after(() => page.ws.terminate());
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(page.ws.readyState, page.ws.OPEN);
    return page.changes.map(({ name, value }) => [name, typeof value]);
  };

  // The same version again, as after a restart of the computer.
  const same = await serve(t, { data });
  assert.deepEqual(await told(same, before), []);
  await same.close();

  // An update. In every version since 1.4 a page that hears of other settings starts again when
  // it is looked at next, unless a video is there or somebody types. That is what this uses.
  const updated = await serve(t, { data, page: "<!doctype html><p>the new app</p>" });
  const word = [["harbor.settingsOfNewerApp", "string"]];
  assert.deepEqual(await told(updated, before), word);
  // The ticket that every version up to 1.6.1 gave.
  const session = updated.app.auth.session(cookie.split("=")[1]);
  assert.deepEqual(await told(updated, createHash("sha256").update(`socket ${session.id}`).digest("base64url")), word);
  // It is only said, never saved.
  const { ticket, items } = (await updated.call("/api/state", { cookie })).json;
  assert.equal("harbor.settingsOfNewerApp" in items, false);

  assert.deepEqual(await told(updated, ticket), []);
  await assert.rejects(connect(updated, { cookie, ticket: "wrong" }), /403/);
});
