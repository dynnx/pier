import assert from "node:assert/strict";
import test from "node:test";
import type { Backup } from "../src/lib/backup.ts";
import { backupMissing } from "../src/lib/backup-missing.ts";
import { PHONE_FILE_MAX } from "../src/lib/backup.ts";
import { backupPage } from "../src/lib/tv-backup.ts";

const made = (unread?: Backup["unread"]) => ({ unread }) as Backup;
const said = (backup: Backup) => backupMissing(backup, (text) => text);
const words = {
  language: "en",
  direction: "ltr" as const,
  title: "Backup",
  save: "Save",
  restore: "Restore",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  tooBig: "Too big",
};

test("a backup says which lists could not be read, and nothing when all of them could", () => {
  assert.equal(said(made()), "");
  assert.equal(said(made([])), "");
  assert.match(said(made(["themes"])), /^Some of your themes may be missing/);
  assert.match(said(made(["music"])), /^Some of your Music lists may be missing/);
  assert.match(said(made(["music", "themes"])), /^Some of your themes and Music lists may/);
});

test("the page on the phone says it too, as plain text", () => {
  assert.doesNotMatch(backupPage(words), /id="missing"/);
  const page = backupPage(words, "Gone: <b>themes</b>");
  assert.match(page, /<p id="missing">Gone: &#60;b&#62;themes/);
});

test("the phone says that a file is too big, before sending it or when the TV refuses it", async () => {
  const script = backupPage(words).split("<script>")[1].split("</script>")[0];
  const send = async (size: number, status: number) => {
    const say = {
      textContent: "",
      dataset: { sending: "Sending", sent: "Sent", failed: "Failed", big: "Too big" },
    };
    const file = { files: [{ size }], value: "x", onchange: () => {} };
    const parts: Record<string, object> = { save: {}, file, say };
    let sent = 0;
    const answer = async () => ({ ok: status < 300, status: (sent++, status) });
    new Function("document", "location", "fetch", script)(
      { getElementById: (id: string) => parts[id] },
      { pathname: "/abc" },
      answer,
    );
    file.onchange();
    await new Promise((done) => setTimeout(done, 5));
    return [say.textContent, sent];
  };
  assert.deepEqual(await send(PHONE_FILE_MAX, 204), ["Sent", 1]);
  assert.deepEqual(await send(PHONE_FILE_MAX + 1, 204), ["Too big", 0]);
  assert.deepEqual(await send(9, 413), ["Too big", 1]);
  assert.deepEqual(await send(9, 500), ["Failed", 1]);
});
