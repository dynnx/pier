#!/usr/bin/env node
// Git leaves out two parts of the Mac app: the extension runtime (resources/capstan) and the game
// engine (resources/pokemon-engine). An app without them builds just as well, and 1.6.0 went out
// that way. This stops a build in which a file of theirs is missing, changed or new, by the list in
// mac-parts.sha256, and starts the engine once. scripts/capstan-verify.mjs starts the runtime.
//
//   node scripts/mac-parts.mjs                   looks in src-tauri/resources
//   node scripts/mac-parts.mjs FOLDER            looks in another one, like the resources of a finished app
//   node scripts/mac-parts.mjs FOLDER --write    makes the list anew, when a part was built again
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const list = join(here, "mac-parts.sha256");
const [given] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const folder = resolve(given ?? join(here, "../src-tauri/resources"));
const parts = { capstan: "the extension runtime", "pokemon-engine": "the game engine" };

/** "checksum  path" of every file of a part, git's placeholder left out. */
function filesOf(part) {
  const root = join(folder, part);
  if (!existsSync(root)) return new Map();
  return new Map(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory() && entry.name !== ".gitkeep")
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [
        relative(folder, file),
        createHash("sha256").update(readFileSync(file)).digest("hex"),
      ]),
  );
}

if (process.argv.includes("--write")) {
  const all = Object.keys(parts).flatMap((part) => [...filesOf(part)]);
  writeFileSync(list, all.map(([path, sum]) => `${sum}  ${path}\n`).join(""));
  console.log(`[parts] wrote ${all.length} files to ${list}`);
  process.exit(0);
}

const wanted = new Map(
  [...readFileSync(list, "utf8").matchAll(/^([0-9a-f]{64}) {2}(.+)$/gm)].map(([, sum, path]) => [
    path,
    sum,
  ]),
);
const bad = [];
for (const [part, name] of Object.entries(parts)) {
  const there = filesOf(part);
  const listed = [...wanted.keys()].filter((path) => path.startsWith(`${part}/`));
  const wrong = [
    ...listed.filter((path) => there.get(path) !== wanted.get(path)),
    ...[...there.keys()].filter((path) => !wanted.has(path)),
  ];
  if (!there.size || !listed.length) bad.push(`${name} (resources/${part}) is missing`);
  else if (wrong.length) {
    bad.push(
      `${name} (resources/${part}) is not the listed one: ${wrong[0]}, ${wrong.length} in all`,
    );
  }
}
if (!bad.length) {
  // A whole engine answers that this is no save file, and ends with 1.
  const { stdout, error } = spawnSync(join(folder, "pokemon-engine/Harbor.PokemonEngine"), {
    input: '{"op":"inspect","data":"AAAA","name":"x.sav"}\n',
    encoding: "utf8",
    timeout: 90_000,
  });
  if (!/"ok":\s*false/.test(stdout ?? "")) {
    bad.push(`the game engine doesn't answer${error ? `: ${error.message}` : ""}`);
  }
}

if (bad.length) {
  for (const line of bad) console.error(`[parts] ${line}`);
  console.error(`[parts] looked in ${folder}`);
  process.exit(1);
}
console.log("[parts] extension runtime and game engine are whole");
