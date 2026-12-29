// Subling's first page in Pier: signed out, the way to sign in is at the top; signed in, it is gone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

const read = (path) => readFileSync(new URL(`../public/subling/${path}`, import.meta.url), "utf8");
const prelude = read("host/prelude.js");
const markup = read("home/home.html").replace(/<script[^>]*>[\s\S]*?<\/script>|<link[^>]*>/g, "");

async function open(path) {
  const dom = new JSDOM(markup, { url: `http://localhost/subling/${path}`, runScripts: "outside-only" });
  const { window } = dom;
  class Sheet {
    replaceSync() {}
  }
  window.CSSStyleSheet = Sheet;
  Object.defineProperty(window.document, "adoptedStyleSheets", { value: [], writable: true });
  const host = { request() {}, player() {}, navigated() {}, theme: () => ({ mode: "dark", css: "" }) };
  Object.defineProperty(window.document, "currentScript", { value: { dataset: { kind: "page" } } });
  const g = {
    parent: { __sublingHost: host, navigator: {} },
    addEventListener: window.addEventListener.bind(window),
  };
  new Function(
    "globalThis", "document", "location", "navigator", "MutationObserver", "CSSStyleSheet", "NodeFilter",
    prelude,
  )(g, window.document, window.location, window.navigator, window.MutationObserver, Sheet, window.NodeFilter);
  await new Promise((done) => window.addEventListener("load", done, { once: true }));
  const says = async (text) => {
    window.document.getElementById("syncState").textContent = text;
    await new Promise((done) => setTimeout(done, 30));
    return window.document.querySelector(".hero .pier-signin:not([hidden])");
  };
  return { window, says };
}

test("signed out it is at the top, and goes where Sync: off goes", async () => {
  const { window, says } = await open("home/home.html");
  assert.equal(await says("checking…"), null, "nothing until it is known");
  const button = await says("off");
  assert.equal(button?.textContent, "Sign in to sync");
  assert.equal(button.getAttribute("href"), window.document.getElementById("syncState").parentElement.getAttribute("href"));
});

test("signed in it is gone, and it comes back after signing out, once", async () => {
  const { window, says } = await open("home/home.html");
  await says("off");
  assert.equal(await says("2 min ago"), null);
  assert.ok(await says("off"));
  assert.equal(window.document.querySelectorAll(".pier-signin").length, 1);
});
