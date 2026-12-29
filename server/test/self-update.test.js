import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { ROOT } from "../src/config.js";
import { folder } from "./help.js";

const run = promisify(execFile);
const skip = process.platform === "win32" ? "this is the script for Linux and Mac" : false;

/** A Pier Server folder on 1.0.0, a release 1.1.0, and stand-ins for curl, npm and docker. */
async function stage(t, { docker = false } = {}) {
  const top = await folder(t);
  const dir = join(top, "pier-server");
  const bin = join(top, "bin");
  const tell = join(top, "answer");
  const release = async (path, version) => {
    await mkdir(join(path, "src"), { recursive: true });
    await writeFile(join(path, "package.json"), JSON.stringify({ name: "x", version }, null, 2));
    await writeFile(join(path, "src", "main.js"), `// ${version}\n`);
    await writeFile(join(path, "src", "update-cli.js"), `process.stdout.write(require("node:fs").readFileSync(${JSON.stringify(tell)}, "utf8"));\n`);
    if (docker) await writeFile(join(path, "docker-compose.yml"), "services: {}\n");
  };
  await release(dir, "1.0.0");
  await mkdir(join(dir, "scripts"));
  await cp(join(ROOT, "scripts", "self-update.sh"), join(dir, "scripts", "self-update.sh"));
  await mkdir(join(dir, "node_modules"));
  await writeFile(join(dir, "node_modules", "mark"), "old");
  await writeFile(join(dir, ".env"), "MINE=1\n");
  const pack = async (version) => {
    await release(join(top, "pack", "release"), version);
    await writeFile(join(top, "pack", "release", "added.txt"), "new");
    await run("tar", ["-czf", join(top, "release.tar.gz"), "-C", join(top, "pack"), "release"]);
  };
  await pack("1.1.0");
  await mkdir(bin);
  const tool = async (name, text) => {
    await writeFile(join(bin, name), `#!/bin/sh\n${text}\n`);
    await chmod(join(bin, name), 0o755);
  };
  const log = join(top, "log");
  await tool("curl", `cat >/dev/null; while [ $# -gt 0 ]; do [ "$1" = -o ] && cp '${top}/release.tar.gz' "$2"; shift; done; echo curl >>'${log}'`);
  await tool("npm", `echo "npm $*" >>'${log}'; [ -f '${top}/npm-fails' ] && exit 1; mkdir -p node_modules && echo new >node_modules/mark`);
  await tool("docker", `echo "docker $*" >>'${log}'
case "$*" in
  "compose ps"*) echo id ;;
  "compose exec"*) cat '${tell}' ;;
  "compose up"*--build*) [ ! -f '${top}/build-fails' ] || exit 1 ;;
  "inspect"*) cat '${top}/health' ;;
esac`);
  await writeFile(join(top, "health"), "healthy");
  const answer = ({ asked = "", version = "1.1.0", install = 1 } = {}) =>
    writeFile(tell, `HARBOR_CURRENT=1.0.0\nHARBOR_CHANNEL=public\nHARBOR_ASKED=${asked}\nHARBOR_LATEST=${version}\nHARBOR_TAG=v${version}\nHARBOR_AVAILABLE=1\nHARBOR_INSTALL=${install}\n`);
  await answer();
  const text = (...path) => readFile(join(dir, ...path), "utf8").catch(() => null);
  return {
    top,
    dir,
    answer,
    text,
    tool,
    release: pack,
    go: (...args) =>
      run("sh", [join(dir, "scripts", "self-update.sh"), ...args], { env: { ...process.env, TMPDIR: top, PATH: `${bin}:${process.env.PATH}`, HARBOR_UPDATE_DOCKER: docker ? "1" : "0", HARBOR_UPDATE_COPY: "", HARBOR_UPDATE_TOKEN: "" } }).then(
        ({ stdout }) => ({ code: 0, out: stdout }),
        (error) => ({ code: error.code, out: error.stdout + error.stderr }),
      ),
    version: async () => JSON.parse(await text("package.json")).version,
    downloads: async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter((l) => l === "curl").length,
  };
}

test("an update brings the new files and their packages, and can be taken back", { skip }, async (t) => {
  const s = await stage(t);
  const { code, out } = await s.go();
  assert.equal(code, 0, out);
  assert.equal(await s.version(), "1.1.0");
  assert.equal((await s.text("node_modules", "mark")).trim(), "new");
  assert.equal(await s.text("added.txt"), "new");
  assert.equal(await s.text(".env"), "MINE=1\n");
  assert.equal((await s.go("--rollback")).code, 0);
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.text("node_modules", "mark"), "old");
  assert.ok(!existsSync(join(s.dir, ".update-lock")));
});

test("packages that can't be fetched leave everything as it was", { skip }, async (t) => {
  const s = await stage(t);
  await writeFile(join(s.top, "npm-fails"), "");
  const { code, out } = await s.go();
  assert.notEqual(code, 0);
  assert.doesNotMatch(out, /is now 1\.1\.0/);
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.text("src", "main.js"), "// 1.0.0\n");
  assert.equal(await s.text("node_modules", "mark"), "old");
  await rm(join(s.top, "npm-fails"));
  assert.equal((await s.go()).code, 0, "the next try works");
  assert.equal(await s.version(), "1.1.0");
});

test("a copy that stops halfway is put back", { skip }, async (t) => {
  const s = await stage(t);
  // Fails for the last part of the release only, after other files were replaced.
  await s.tool("cp", `case "$*" in *"/release/src "*) exit 1 ;; esac\nexec /bin/cp "$@"`);
  assert.notEqual((await s.go()).code, 0);
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.text("src", "main.js"), "// 1.0.0\n");
  assert.equal(await s.text("added.txt"), null);
  assert.equal(await s.text("node_modules", "mark"), "old");
});

test("a release that did not start is not tried again by itself, only when asked", { skip }, async (t) => {
  const s = await stage(t, { docker: true });
  await writeFile(join(s.top, "health"), "unhealthy");
  await s.answer({ asked: Date.now() - 5000 });
  await s.go("--auto");
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.downloads(), 1);
  await s.go("--auto");
  assert.equal(await s.downloads(), 1, "the same Install press does not count twice");
  await s.answer();
  await s.go("--auto");
  assert.equal(await s.downloads(), 1, "nor when Pier cleared or cancelled the press");
  await writeFile(join(s.top, "health"), "healthy");
  await s.answer({ version: "1.1.0", asked: Date.now() + 5000 });
  await s.go("--auto");
  assert.equal(await s.downloads(), 2);
  assert.equal(await s.version(), "1.1.0");
});

test("a version somebody went back from stays away until there is a newer one", { skip }, async (t) => {
  const s = await stage(t);
  await s.go("--auto");
  assert.equal(await s.version(), "1.1.0");
  await s.go("--rollback");
  await s.go("--auto");
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.downloads(), 1);
  await s.answer({ version: "1.2.0" });
  await s.go("--auto");
  assert.equal(await s.downloads(), 2, "a newer one is fetched");
  await s.answer();
  assert.equal((await s.go()).code, 0, "by hand it always works");
  assert.equal(await s.version(), "1.1.0");
});

test("a build that fails is put back and not tried again by itself", { skip }, async (t) => {
  const s = await stage(t, { docker: true });
  await writeFile(join(s.top, "build-fails"), "");
  await s.go("--auto");
  assert.equal(await s.version(), "1.0.0");
  await s.go("--auto");
  assert.equal(await s.downloads(), 1);
});

test("a failed release is put back also when that can't be noted", { skip }, async (t) => {
  const s = await stage(t, { docker: true });
  await writeFile(join(s.top, "health"), "unhealthy");
  await mkdir(join(s.dir, ".update-skipped"));
  await s.go("--auto");
  assert.equal(await s.version(), "1.0.0");
  assert.ok(!existsSync(join(s.dir, ".update-lock")));
});

test("an older version chosen by hand stays, and one that failed stays away too", { skip }, async (t) => {
  const s = await stage(t, { docker: true });
  await writeFile(join(s.top, "health"), "unhealthy");
  await s.go("--auto");
  await writeFile(join(s.top, "health"), "healthy");
  await s.release("0.9.0");
  await s.answer({ version: "0.9.0" });
  assert.equal((await s.go("--version", "0.9.0")).code, 0);
  assert.equal(await s.version(), "0.9.0");
  const downloads = await s.downloads();
  for (const version of ["1.0.0", "1.1.0"]) {
    await s.answer({ version });
    await s.go("--auto");
  }
  assert.equal(await s.downloads(), downloads);
});

test("a copy cut off by a power cut is repaired", { skip }, async (t) => {
  for (const args of [[], ["--rollback"]]) {
    const s = await stage(t);
    // Kills the script itself, so nothing of it can clean up.
    await s.tool("cp", `case "$*" in *"/release/src "*) rm -rf '${s.dir}/src'; kill -9 $PPID; exit 1 ;; esac\nexec /bin/cp "$@"`);
    await s.go();
    assert.equal(await s.text("src", "main.js"), null, "it really was cut off");
    await rm(join(s.dir, ".update-lock"), { recursive: true });
    await s.go(...args);
    assert.equal(await s.version(), "1.0.0");
    assert.equal(await s.text("src", "main.js"), "// 1.0.0\n");
    assert.equal(await s.text("node_modules", "mark"), "old");
    await s.tool("cp", `exec /bin/cp "$@"`);
    await s.go("--auto");
    assert.equal(await s.version(), "1.1.0", "the release was not to blame");
  }
});

test("a disk that is full while going back too is repaired by the next run", { skip }, async (t) => {
  const s = await stage(t);
  // From the last part of the release on, nothing can be copied any more.
  await s.tool("cp", `case "$*" in *"/release/src "*) touch '${s.top}/is-full' ;; esac\n[ ! -f '${s.top}/is-full' ] || exit 1\nexec /bin/cp "$@"`);
  assert.notEqual((await s.go("--auto")).code, 0);
  assert.equal(await s.version(), "1.1.0", "really half and half");
  await s.tool("cp", `exec /bin/cp "$@"`);
  await s.go("--auto");
  assert.equal(await s.version(), "1.0.0");
  assert.equal(await s.text("src", "main.js"), "// 1.0.0\n");
  assert.equal(await s.text("node_modules", "mark"), "old");
  assert.ok(!existsSync(join(s.dir, ".update-lock")));
  await s.go("--auto");
  assert.equal(await s.version(), "1.1.0");
});

test("no room for the copy of the old version changes nothing, and that copy is never used", { skip }, async (t) => {
  const s = await stage(t);
  // Stops while the copy is unpacked, after its first file.
  await s.tool("tar", `case "$*" in *".previous -xf -") echo '{ "version": "0.0.0" }' >'${s.dir}.previous/package.json'; exit 1 ;; esac\nexec /usr/bin/tar "$@"`);
  assert.notEqual((await s.go()).code, 0);
  assert.equal(await s.version(), "1.0.0");
  assert.notEqual((await s.go("--rollback")).code, 0);
  assert.equal(await s.version(), "1.0.0");
  await mkdir(`${s.dir}.previous`);
  await writeFile(`${s.dir}.previous/package.json`, '{ "version": "0.0.0" }');
  assert.notEqual((await s.go("--rollback")).code, 0, "a copy an older script left unfinished");
  assert.equal(await s.version(), "1.0.0");
});

// The Windows script. Only its text can be checked where there is no PowerShell.
const windows = () => readFile(join(ROOT, "scripts", "self-update.ps1"), "utf8");

test("the Windows script never puts back a copy that was not finished", async () => {
  const text = await windows();
  const restore = text.slice(text.indexOf("function Restore("), text.indexOf("function Lock-Update"));
  const refused = restore.search(/if \(-not \(Test-Path "\$Prev\\\.harbor-previous-version"[^\n]*Stop-Update/);
  assert.ok(refused > 0, "a copy without its last file is refused");
  assert.ok(refused < restore.indexOf("Remove-Entry") && refused < restore.indexOf("Set-Entry"), "before anything is changed");
  assert.match(restore, /if \(-not \$bad\) \{ Remove-Entry \$Half \}/, "going back that failed is tried again next time");

  const keeping = text.slice(text.indexOf('Say "Keeping a copy'), text.indexOf('Say "Copying $Latest in."'));
  const thrown = keeping.indexOf("} catch {");
  assert.ok(thrown > keeping.indexOf("Copy-Item"), "a copy that fails is noticed");
  assert.match(keeping.slice(thrown), /Remove-Item -LiteralPath \$Prev[\s\S]*Stop-Update[\s\S]*\.harbor-previous-version/, "removed, and only a whole one is marked");
});

async function powershell() {
  for (const name of ["powershell", "pwsh"]) {
    try {
      await run(name, ["-NoProfile", "-Command", "exit 0"]);
      return name;
    } catch {}
  }
  return "";
}

test("the Windows script, run for real: unfinished copy refused, whole copy put back", async (t) => {
  const shell = await powershell();
  if (!shell) return t.skip("there is no PowerShell here");
  const dir = join(await folder(t), "pier-server");
  const prev = `${dir}.previous`;
  for (const [path, version] of [[dir, "1.1.0"], [prev, "1.0.0"]]) {
    await mkdir(join(path, "src"), { recursive: true });
    await writeFile(join(path, "package.json"), JSON.stringify({ name: "x", version }));
    await writeFile(join(path, "src", "update-cli.js"), "");
  }
  await mkdir(join(dir, "scripts"));
  await cp(join(ROOT, "scripts", "self-update.ps1"), join(dir, "scripts", "self-update.ps1"));
  const back = () => run(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "scripts", "self-update.ps1"), "-Rollback"], { env: { ...process.env, HARBOR_UPDATE_DOCKER: "0" } });
  const version = async () => JSON.parse(await readFile(join(dir, "package.json"), "utf8")).version;
  await assert.rejects(back(), /not complete/);
  assert.equal(await version(), "1.1.0");
  await writeFile(join(prev, ".harbor-previous-version"), "1.0.0\n");
  await back();
  assert.equal(await version(), "1.0.0");
});
