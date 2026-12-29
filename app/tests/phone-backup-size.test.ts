import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

type Offer = { page: string; file: string; maxFile?: number };
let offer: Offer | null = null;
const scope = globalThis as unknown as { window: Record<string, unknown> };
scope.window ??= globalThis as never;
scope.window.__TAURI_INTERNALS__ = {
  transformCallback: () => 1,
  invoke: async (command: string, args: { offer: Offer }) => {
    if (command === "lan_ip") return "192.168.0.2";
    if (command !== "backup_desk_open") return 1;
    offer = args.offer;
    return { port: 1, word: "abc" };
  },
};
scope.window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };

const { applyBackup, parseBackup } = await import("../src/lib/backup.ts");
const { deleteFontData, loadFontData, saveFontData } = await import("../src/lib/font-storage.ts");
const { backupMissing } = await import("../src/lib/backup-missing.ts");
const { openBackupDesk } = await import("../src/lib/tv-backup.ts");

const MB = 1024 * 1024;
const words = {
  language: "en",
  direction: "ltr" as const,
  title: "",
  save: "",
  restore: "",
  sending: "",
  sent: "",
  failed: "",
  tooBig: "",
};
/** An uploaded font of this many letters, as it is stored. */
const font = (letters: number) => {
  const head = "data:font/ttf;base64,";
  return head + "A".repeat(letters - head.length);
};
/** What the television hands to the phone, and the most it takes back. */
async function handedOut(): Promise<{ file: string; most: number; page: string }> {
  offer = null;
  await openBackupDesk(
    words,
    () => undefined,
    (backup) => backupMissing(backup, (text) => text),
  );
  const { file, page, maxFile } = offer as unknown as Offer;
  // Before this there was one number in backup_desk.rs.
  return { file, page, most: maxFile ?? 24 * MB };
}
const size = (text: string) => Buffer.byteLength(text);

test("the largest font there may be goes along, and the file is taken back", async () => {
  localStorage.setItem("harbor.settings", "{}");
  const largest = font(Math.ceil((32 * MB) / 3) * 4 + 21);
  await saveFontData("large", largest);
  const { file, most, page } = await handedOut();
  assert.ok(size(file) <= most, `${size(file)} of ${most}`);
  assert.ok(page.includes(`size>${most}`), "the phone looks before it sends");
  await deleteFontData("large");
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  assert.equal((await loadFontData("large"))?.length, largest.length);
  await deleteFontData("large");
});

test("at just under and just over the limit, what is handed out can always come back", async () => {
  localStorage.setItem("harbor.search.recent", JSON.stringify(["été", "ночь", "\u{1F319}"]));
  localStorage.setItem("harbor.watchlist.v1.a", JSON.stringify(["été", "ночь", '"'.repeat(999)]));
  await saveFontData("small", font(40 * MB));
  const { file, most } = await handedOut();
  // As much as fits beside the small one, with a few bytes to spare for the counting.
  const room = most - size(file);
  assert.ok(room > 0);
  for (const [more, both] of [
    [-100, true],
    [+100, false],
  ] as const) {
    // It has to be the larger one, so that it is the one to stay.
    await deleteFontData("small");
    await saveFontData("small", font(20 * MB));
    await saveFontData("other", font(20 * MB + room + more));
    const next = await handedOut();
    assert.ok(size(next.file) <= next.most, `${size(next.file)}`);
    const read = parseBackup(next.file);
    assert.ok(read.ok);
    assert.deepEqual(
      Object.keys(read.backup.fonts ?? {}).sort(),
      both ? ["other", "small"] : ["small"],
    );
    assert.equal(/pictures, fonts, avatar packs or extensions were too big/.test(next.page), !both);
    // The one that stayed behind is still here after a restore.
    await applyBackup(read.backup);
    assert.ok(await loadFontData("other"));
    await deleteFontData("other");
  }
});

test("a file from before still restores", async () => {
  await deleteFontData("small");
  const file = JSON.stringify({
    format: "harbor-backup",
    sections: ["settings"],
    data: { "harbor.search.recent": "[]", "harbor.settings": "{}" },
    fonts: { old: font(17 * MB) },
  });
  const { most } = await handedOut();
  assert.ok(size(file) <= most);
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  assert.equal((await loadFontData("old"))?.length, 17 * MB);
});
