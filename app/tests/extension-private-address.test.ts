import assert from "node:assert/strict";
import test from "node:test";
import { assertSafeUrl } from "../src/lib/manga/plugins/host-http.ts";

test("a site whose name starts with fc, fd or fe80 is an ordinary site", () => {
  for (const url of [
    "https://fdroid.org/repo/index.json",
    "https://fc2.com/",
    "https://fcbarcelona.com/",
    "https://fd.io/",
    "https://fdfd.example/",
    "https://fe80.example/",
    "https://www.fdroid.org/",
  ])
    assert.equal(assertSafeUrl(url), url);
});

test("a public IPv6 address is allowed", () => {
  for (const host of ["[2606:4700:4700::1111]", "[2001:4860:4860::8888]", "[2a00:fd00::1]"])
    assert.equal(assertSafeUrl(`https://${host}/`), `https://${host}/`);
});

test("private and link-local IPv6 addresses stay blocked, however they are written", () => {
  for (const host of [
    "[fc00::1]",
    "[fd00::1]",
    "[fd12:3456:789a:1::1]",
    "[FD12:3456:789A:1::1]",
    "[fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]",
    "[fcab:0000:0000:0000:0000:0000:0000:0001]",
    "[fe80::1]",
    "[fe90::1]",
    "[febf::1]",
    "[::1]",
    "[0:0:0:0:0:0:0:1]",
    "[::]",
    "[::ffff:192.168.1.1]",
    "[::ffff:127.0.0.1]",
    "[64:ff9b::192.168.1.1]",
  ])
    assert.throws(() => assertSafeUrl(`http://${host}/`), /blocked private host/, host);
});

test("home addresses and names stay blocked", () => {
  for (const host of ["192.168.1.50", "10.0.0.1", "172.16.0.1", "100.64.0.1", "127.0.0.1", "0x7f.1"])
    assert.throws(() => assertSafeUrl(`http://${host}/`), /blocked private host/, host);
  for (const host of ["localhost", "fd.localhost", "fdroid.local", "fc.internal"])
    assert.throws(() => assertSafeUrl(`http://${host}/`), /blocked private host/, host);
});
