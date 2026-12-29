// Brings Subling's lyrics page, as it is inside Spotify, into public/subling-music for Pier's own
// music player (src/lib/music/subling-page.ts).
//
//   node scripts/vendor-subling-music.mjs ~/Developer/Subling    copies from a built checkout
//
// It is newer than public/subling and only a page: the words, cards and translations still come from
// the engine there, through host/prelude.js and ios/shim.js. Subling's files stay as they are but for
// the bridge lookups and the words that name Spotify, since here Pier is the player.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public/subling-music");
const [checkout] = process.argv.slice(2);
if (!checkout) {
  console.error("Usage: node scripts/vendor-subling-music.mjs <built Subling checkout>");
  process.exit(1);
}
const source = resolve(checkout);
const web = join(source, "dist/mac/Web");
const app = JSON.parse(readFileSync(join(web, "mac/app.json"), "utf8"));

const patches = {
  "mac/mpv-glue.js": [
    [
      "g.webkit && g.webkit.messageHandlers && g.webkit.messageHandlers.mpv",
      "g.__slHandlers && g.__slHandlers.mpv",
    ],
    ["SL.look ? 'Spotify' : 'The music player'", "SL.look ? 'Pier' : 'The music player'"],
    // This page has an address of its own, which is how content/main.js notices the next song.
    [
      "if (!HOST.framed) history.replaceState(null, '', location.pathname + '?m='",
      "history.replaceState(null, '', location.pathname + '?m='",
    ],
    [
      "if (!HOST.framed) history.replaceState(null, '', location.pathname);",
      "history.replaceState(null, '', location.pathname);",
    ],
    // Pier can move a song's lyrics or find better ones while it plays.
    [
      "    ensureTracks();\n    if (SL.player) SL.player.render(true);\n    setTimeout(openLyricsList, 300);",
      "    const had = SL.Tracks.get(id);\n    if (had && JSON.stringify(had.cues) !== JSON.stringify(cues)) SL.Tracks.remove(id);\n    ensureTracks();\n    if (SL.player) SL.player.render(true);\n    setTimeout(openLyricsList, 300);",
    ],
    ["Cards made in Spotify have no sound.", "Cards made from a song have no sound."],
  ],
  "content/card.js": [["<h4>In this video</h4>", "<h4>In this song</h4>"]],
  "spicetify/player.js": [
    ["g.webkit.messageHandlers.spot", "g.__slHandlers.spot"],
    ["Spotify doesn’t allow shuffle to be changed here", "Shuffle can’t be changed here"],
    ["Spotify doesn’t allow repeat here", "Repeat can’t be changed here"],
    ["Spotify doesn’t allow skipping here", "This song can’t be skipped"],
    ["No more skips for now with Spotify Free", "No more skips for now"],
    [
      "Spotify didn’t start that. It may not be available here, or Spotify Free only plays this list shuffled.",
      "That didn’t start. It may not be available here.",
    ],
    ["You’re offline, so Spotify can’t do that now.", "You’re offline, so that can’t be done now."],
    ["Spotify didn’t do that. Try it in Spotify itself.", "That didn’t work. Try it again."],
    ['aria-label="Search Spotify"', 'aria-label="Search music"'],
    ["You’re offline, so Spotify can’t search.", "You’re offline, so nothing can be searched."],
    ["Spotify’s search didn’t answer.", "The search didn’t answer."],
    ["Spotify didn’t give the queue.", "The queue didn’t load."],
    ["Spotify can’t play this one here.", "This one can’t be played here."],
  ],
};
const everywhere = {
  "spicetify/player.js": [["Spotify didn’t give this list.", "This list didn’t load."]],
};

rmSync(out, { recursive: true, force: true });
const scripts = [];
const take = (from, name) => {
  let text = readFileSync(from, "utf8");
  for (const [old, next] of patches[name] ?? []) {
    if (text.split(old).length !== 2) throw new Error(`${name}: not found once: ${old}`);
    text = text.replace(old, () => next);
  }
  for (const [old, next] of everywhere[name] ?? []) text = text.replaceAll(old, next);
  // One choice less: over Pier the lyrics always take the whole window.
  if (name === "spicetify/player.js") {
    const at = text.indexOf("  L.inSheet = (sec) => {");
    const end = text.indexOf("\n  };\n", at);
    if (at < 0 || end < 0) throw new Error("player.js: the choice of place moved");
    text = text.slice(0, at) + text.slice(end + 6);
  }
  mkdirSync(dirname(join(out, name)), { recursive: true });
  writeFileSync(join(out, name), text);
  scripts.push(name);
};
for (const name of app.content) {
  // The order of Subling's own build for Spotify (spicetify/build.mjs).
  if (name === "mac/flow.js") take(join(source, "spicetify/look.js"), "spicetify/look.js");
  take(join(web, name), name);
  if (name === "mac/mpv-glue.js") take(join(source, "spicetify/player.js"), "spicetify/player.js");
}
cpSync(join(source, "LICENSE"), join(out, "LICENSE"));

const tag = (src, more = "") => `<script src="${src}"${more}></script>`;
const style = `<style>html{color-scheme:dark}#ctl .lib{display:none!important}#ctl .home{right:-6px!important}</style>`;
const page = readFileSync(join(web, "mac/overlay.html"), "utf8")
  .replace("</head>", () => `${style}\n</head>`)
  .replace("</body>", () =>
    [
      tag("/subling/host/manifest.js"),
      tag("/subling/host/prelude.js", ' data-kind="content"'),
      tag("/subling-music-host.js"),
      tag("/subling/ios/shim.js"),
      // As in Spotify, they run once the page's own elements are there.
      ...scripts.map((name) => tag(name, " defer")),
      "</body>",
    ].join("\n"),
  );
writeFileSync(join(out, "index.html"), page);
writeFileSync(join(out, "VERSION"), `${app.version}\n`);
console.log(`Subling ${app.version}: ${scripts.length} files`);
