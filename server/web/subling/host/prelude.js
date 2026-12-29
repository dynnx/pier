/* Harbor's side of every Subling page (engine, pages, the overlay over the video). Loaded before
 * ios/shim.js: says which kind of page this is and hands the shim's requests to Harbor, the parent
 * window (src/lib/subling/host.ts). */
(function (g) {
  "use strict";
  const kind = document.currentScript.dataset.kind;
  const host = g.parent !== g && g.parent.__sublingHost;
  g.__SL_CTX = { kind, platform: "mac", manifest: g.__slManifest };
  // Pier Server: this runs in a browser, which may have speech recognition and a microphone.
  g.__slBrowser = !!(g.parent !== g && g.parent.__HARBOR_SERVER__);
  if (!host) return;
  g.__slHandlers = {
    sl: { postMessage: (body) => host.request(kind, g, body) },
    mpv: { postMessage: (body) => host.player(g, body) },
  };
  if (kind === "engine") return;

  // A browser has no clipboard on a page opened over plain http. Harbor has its own way there.
  const clipboard = !navigator.clipboard && g.parent.navigator.clipboard;
  if (clipboard) Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });

  // Links to the web open in the browser, never inside Harbor.
  const web = (url) => /^https?:/.test(url) && new URL(url).host !== location.host;
  document.addEventListener(
    "click",
    (e) => {
      const a = e.target.closest && e.target.closest("a[href]");
      if (!a || !web(a.href)) return;
      e.preventDefault();
      host.openExternal(a.href);
    },
    true,
  );
  g.open = (url) => {
    const full = new URL(String(url), location.href).href;
    if (web(full)) host.openExternal(full);
    else if (kind === "page") location.href = full;
    return null;
  };

  // The web view has no confirm() or alert(). Harbor asks instead; after a yes the same click is
  // made again, and this time the same question, asked at once or a moment later, gets true.
  let clicked = null;
  let approved = null;
  document.addEventListener("click", (e) => (clicked = e.composedPath()[0]), true);
  g.alert = (text) => void host.ask(String(text), true);
  g.confirm = (text) => {
    if (approved && approved.text === text && Date.now() < approved.until) {
      approved = null;
      return true;
    }
    const target = clicked;
    host.ask(String(text), false, kind === "content").then((ok) => {
      if (!ok || !target || !target.isConnected) return;
      approved = { text, until: Date.now() + 4000 };
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    });
    return false;
  };
  if (kind !== "page") return;

  // On the server version, keys are kept there with the words: the settings say so.
  if (g.parent.__HARBOR_SERVER__ && location.pathname.includes("/options/")) {
    const tell = () => {
      const texts = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const { data } = texts.currentNode;
        const right = data.replace("stays in this browser", "stays on your Pier server");
        if (right !== data) texts.currentNode.data = right;
      }
    };
    new MutationObserver(tell).observe(document, { childList: true, subtree: true });
  }

  // Harbor's theme: its colours under Subling's names, light or dark to match.
  const root = document.documentElement;
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  let mode = "";
  g.__slTheme = () => {
    const theme = host.theme();
    mode = theme.mode;
    sheet.replaceSync(theme.css);
    if (root.dataset.theme !== mode) root.dataset.theme = mode;
  };
  g.__slTheme();
  new MutationObserver(() => {
    if (mode && root.dataset.theme !== mode) root.dataset.theme = mode;
  }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  if (location.pathname.endsWith("/library/library.html") && host.words) metOnWords();
  if (location.pathname.endsWith("/home/home.html")) signInOnHome();
  /** Signed out, the way to sign in stands at the top too, not only as "Sync: off" at the bottom. */
  function signInOnHome() {
    const look = new CSSStyleSheet();
    look.replaceSync(".pier-signin[hidden]{display:none}");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, look];
    document.addEventListener("DOMContentLoaded", () => {
      const state = document.getElementById("syncState");
      const place = document.querySelector(".hero");
      const link = state && state.closest("a");
      if (!link || !place) return;
      const button = document.createElement("a");
      button.className = "btn pier-signin";
      button.href = link.getAttribute("href");
      button.textContent = "Sign in to sync";
      button.hidden = true;
      place.append(button);
      const tell = () => (button.hidden = state.textContent.trim() !== "off");
      new MutationObserver(tell).observe(state, { childList: true, characterData: true, subtree: true });
      tell();
    });
  }
  /** Under each word, in how many places it was met. A press shows them (src/views/subling/journey.tsx). */
  function metOnWords() {
    const look = new CSSStyleSheet();
    look.replaceSync(
      ".pier-met{grid-column:1/-1;justify-self:start;margin-top:2px;padding:2px 0;border:0;background:none;font:inherit;font-size:13px;font-weight:500;color:var(--text2);cursor:pointer;text-align:start}" +
        ".pier-met:hover{color:var(--text);text-decoration:underline;text-underline-offset:3px}",
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, look];
    let turn = 0;
    const draw = async (table) => {
      const mine = ++turn;
      const rows = [...table.querySelectorAll(".wrow[data-w]")].filter(
        (row) => !row.querySelector(".pier-met"),
      );
      const cell = rows[0] && rows[0].querySelector(".w");
      if (!cell || !cell.lang) return;
      const lang = cell.lang;
      const labels = await host.words
        .met(
          lang,
          rows.map((row) => row.dataset.w),
        )
        .catch(() => ({}));
      if (mine !== turn) return;
      for (const row of rows) {
        const word = row.dataset.w;
        const place = row.querySelector(".w");
        if (!place || !row.isConnected || !Object.hasOwn(labels, word)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pier-met";
        button.lang = document.documentElement.lang;
        button.textContent = labels[word];
        button.addEventListener("click", (e) => {
          e.stopPropagation();
          host.words.open(lang, word);
        });
        place.append(button);
      }
    };
    document.addEventListener("DOMContentLoaded", () => {
      const table = document.getElementById("wTable");
      if (!table) return;
      // It draws the whole list again after every change; the buttons put in here are not one.
      const drawn = (changes) => changes.some((one) => one.target === table) && void draw(table);
      new MutationObserver(drawn).observe(table, { childList: true });
      void draw(table);
    });
  }
  g.addEventListener("hashchange", () => host.navigated(g));
  document.addEventListener("DOMContentLoaded", () => host.navigated(g));
})(globalThis);
