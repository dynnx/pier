import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(app, path), "utf8");
const FILES = [...read("scripts/fetch-fonts.mjs").matchAll(/file: "([^"]+)"/g)].map((m) => m[1]);

// A small copy of the project with made-up fonts, and the checksums of those in the script.
function project(t) {
  const root = mkdtempSync(join(tmpdir(), "pier-fonts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "android-tv", "src-tauri/fonts", "bin"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  let script = read("scripts/fetch-fonts.mjs");
  for (const file of FILES) {
    writeFileSync(join(root, "src-tauri/fonts", file), `font ${file}`);
    const sha = createHash("sha256").update(`font ${file}`).digest("hex");
    script = script.replace(
      new RegExp(`(file: "${file}",[\\s\\S]*?sha256: ")[0-9a-f]{64}`),
      (_, before) => before + sha,
    );
  }
  writeFileSync(join(root, "scripts/fetch-fonts.mjs"), script);
  for (const path of [
    "scripts/tauri.mjs",
    "scripts/tauri-args.mjs",
    "scripts/mac-build.sh",
    "scripts/mac-parts.mjs",
    "android-tv/build-apk.sh",
  ]) {
    writeFileSync(join(root, path), read(path));
  }
  // The Mac app's two other parts, made up as well, and the list of their checksums.
  const parts = {
    "capstan/capstan.jar": "runtime",
    "pokemon-engine/Harbor.PokemonEngine": `#!/bin/sh\necho '{"ok": false}'\n`,
  };
  let list = "";
  for (const [path, text] of Object.entries(parts)) {
    mkdirSync(dirname(join(root, "src-tauri/resources", path)), { recursive: true });
    writeFileSync(join(root, "src-tauri/resources", path), text, { mode: 0o755 });
    list += `${createHash("sha256").update(text).digest("hex")}  ${path}\n`;
  }
  writeFileSync(join(root, "scripts/mac-parts.sha256"), list);
  // Tauri itself, and the tools a build starts with: each only leaves a line behind.
  const cli = join(root, "node_modules/@tauri-apps/cli");
  mkdirSync(cli, { recursive: true });
  writeFileSync(join(cli, "package.json"), "{}");
  writeFileSync(join(cli, "tauri.js"), 'console.log("TAURI STARTED");');
  mkdirSync(join(root, "node_modules/.bin"));
  writeFileSync(join(root, "node_modules/.bin/tauri"), '#!/bin/sh\necho "TAURI STARTED"\n', {
    mode: 0o755,
  });
  for (const tool of ["pnpm", "npx", "brew", "python3", "curl"]) {
    writeFileSync(join(root, "bin", tool), `#!/bin/sh\necho "TOOL STARTED ${tool}" >&2\nexit 1\n`);
    chmodSync(join(root, "bin", tool), 0o755);
  }
  writeFileSync(
    join(root, "no-net.mjs"),
    'globalThis.fetch = () => { console.log("DOWNLOAD"); throw new Error("no"); };',
  );
  const run = (command, ...args) => {
    const done = spawnSync(command, args, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        ANDROID_HOME: join(root, "no-sdk"),
        NODE_OPTIONS: `--import=${pathToFileURL(join(root, "no-net.mjs"))}`,
      },
    });
    return { status: done.status, text: done.stdout + done.stderr };
  };
  return { root, font: (file) => join(root, "src-tauri/fonts", file), run };
}

const faults = {
  "all fonts removed": {
    make: (p) => FILES.forEach((file) => rmSync(p.font(file))),
    says: FILES.map((file) => `${file}: missing`),
  },
  "one font removed": { make: (p) => rmSync(p.font(FILES[1])), says: [`${FILES[1]}: missing`] },
  "one font damaged": {
    make: (p) => writeFileSync(p.font(FILES[3]), "half a fo"),
    says: [`${FILES[3]}: damaged, or another version`],
  },
  "a folder in a font's place": {
    make: (p) => {
      rmSync(p.font(FILES[0]));
      mkdirSync(p.font(FILES[0]));
    },
    says: [`${FILES[0]}: can't be read`],
  },
};
const builds = {
  "the check itself": [process.execPath, "scripts/fetch-fonts.mjs", "--check"],
  "tauri build": [process.execPath, "scripts/tauri.mjs", "build"],
  "tauri android build": [process.execPath, "scripts/tauri.mjs", "android", "build", "--apk"],
  "build-apk.sh": ["sh", "android-tv/build-apk.sh", "aarch64"],
  "mac-build.sh --public": ["bash", "scripts/mac-build.sh", "--public"],
};
// The commands of package.json, run the way pnpm does: with Tauri's own command on the path.
const scripts = JSON.parse(read("package.json")).scripts;
for (const name of ["android:build", "tauri:build:linux-system"]) {
  builds[`pnpm ${name}`] = ["sh", "-c", `PATH="$PWD/node_modules/.bin:$PATH"; ${scripts[name]}`];
}
builds["tauri -v build"] = [process.execPath, "scripts/tauri.mjs", "-v", "build"];
const posix = process.platform !== "win32";

for (const [fault, { make, says }] of Object.entries(faults)) {
  for (const [name, command] of Object.entries(builds)) {
    test(`${name} stops with ${fault}`, { skip: !posix }, (t) => {
      const p = project(t);
      make(p);
      const before = readdirSync(join(p.root, "src-tauri/fonts"));
      const { status, text } = p.run(...command);
      assert.equal(status, 1, text);
      for (const line of says) assert.ok(text.includes(line), text);
      assert.equal(
        text.match(/: (missing|damaged|can't)/g).length,
        says.length,
        "names only the wrong ones",
      );
      assert.match(text, /pnpm run setup:fonts/);
      assert.doesNotMatch(text, /DOWNLOAD|STARTED/);
      assert.deepEqual(readdirSync(join(p.root, "src-tauri/fonts")), before);
    });
  }
}

test(
  "with every font in place the builds go on, still without a download",
  { skip: !posix },
  (t) => {
    const p = project(t);
    const goesOn = {
      "the check itself": /all 5 subtitle fonts present and verified/,
      "tauri build": /TAURI STARTED/,
      "tauri android build": /TAURI STARTED/,
      "tauri -v build": /TAURI STARTED/,
      "pnpm android:build": /TAURI STARTED/,
      "pnpm tauri:build:linux-system": /TAURI STARTED/,
      "build-apk.sh": /The Android SDK with its NDK is needed/,
      "mac-build.sh --public": /TOOL STARTED|needs an Apple silicon Mac/,
    };
    for (const [name, command] of Object.entries(builds)) {
      const { text } = p.run(...command);
      assert.match(text, goesOn[name], name);
      assert.doesNotMatch(text, /DOWNLOAD|Not built/, name);
    }
  },
);

test(
  "a Mac build for others stops when only the engine is damaged, before any tool starts",
  { skip: !posix },
  (t) => {
    const p = project(t);
    writeFileSync(join(p.root, "src-tauri/resources/pokemon-engine/Harbor.PokemonEngine"), "half");
    const { status, text } = p.run(...builds["mac-build.sh --public"]);
    assert.equal(status, 1, text);
    assert.match(text, /the game engine .* is not the listed one/);
    assert.match(text, /Not built: Pier would lack a part/);
    assert.doesNotMatch(text, /DOWNLOAD|STARTED/);
  },
);

test("other Tauri commands don't ask for the fonts", { skip: !posix }, (t) => {
  const p = project(t);
  FILES.forEach((file) => rmSync(p.font(file)));
  assert.match(p.run(process.execPath, "scripts/tauri.mjs", "dev").text, /TAURI STARTED/);
  assert.match(
    p.run(process.execPath, "scripts/tauri.mjs", "android", "init").text,
    /TAURI STARTED/,
  );
});

test("no release build script fetches the fonts itself", () => {
  for (const path of [
    "android-tv/build-apk.sh",
    "scripts/mac-build.sh",
    "scripts/windows-build.ps1",
  ]) {
    let script = read(path);
    if (path.endsWith(".ps1")) {
      // Only the separate -Fonts run gets them, and it ends there.
      const own = /if \(\$Fonts\) \{[^}]*fetch-fonts\.mjs'\)\n  return\n\}/;
      assert.match(script, own);
      script = script.replace(own, "");
    }
    const lines = script.split("\n").filter((line) => line.includes("fetch-fonts"));
    assert.equal(lines.length, 1, path);
    assert.match(lines[0], /--check/, path);
  }
});
