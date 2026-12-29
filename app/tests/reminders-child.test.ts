import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

function runner() {
  const h = {
    child: false,
    shown: [] as string[],
    seen: [] as string[],
    asked: 0,
    whileAsking: () => {},
  };
  const entries = ["a", "b"].map((id) => ({ id, name: id, type: "series", episodes: true }));
  const { render } = hookHarness("src/lib/reminders-runner.tsx", "checkAll", {
    "@/components/lists/list-toast": { emitListToast: (text: string) => h.shown.push(text) },
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    "@/lib/child-open": { childIsOpen: () => h.child },
    "@/lib/series-episodes": {
      fetchEpisodeList: async () => {
        h.asked++;
        h.whileAsking();
        return [{ season: 1, episode: 1 }];
      },
    },
    "@/lib/reminders": {
      fireReminderNotification: (entry: { id: string }) => h.shown.push(`sound ${entry.id}`),
      listReminders: () => entries.filter((e) => !h.seen.includes(e.id)),
      markReminderUnseen: () => {},
      setReminderSeen: (id: string) => h.seen.push(id),
    },
    "@/lib/reminders-due": {
      dueEpisodes: (_: unknown, eps: unknown[]) => ({ fresh: eps, premiere: null, seenKeys: ["1x1"] }),
    },
  });
  return Object.assign(h, { check: () => render("", (key: string) => key) as Promise<void> });
}

test("a grown-up's reminder waits while a child is here, and comes once when they are back", async () => {
  const h = runner();
  h.child = true;
  await h.check();
  assert.deepEqual([h.shown, h.seen, h.asked], [[], [], 0]);
  h.child = false;
  await h.check();
  await h.check();
  assert.deepEqual(h.seen, ["a", "b"]);
  assert.equal(h.shown.filter((s) => s.startsWith("sound")).length, 2);
});

test("a child who comes in during the check sees none of it", async () => {
  const h = runner();
  h.whileAsking = () => (h.child = true);
  await h.check();
  assert.deepEqual([h.shown, h.seen, h.asked], [[], [], 1]);
});
