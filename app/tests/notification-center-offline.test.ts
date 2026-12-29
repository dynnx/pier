import assert from "node:assert/strict";
import test from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

type Feed = {
  items: { id: string; read: boolean; kind: string; createdAt: number }[];
  unread: number;
};
const notice = (id: string) => ({ id, read: false, kind: "comment", createdAt: 1 });
const nothing = () => {};

function center() {
  const answers = {
    author: { id: "me" } as { id: string } | null,
    theme: null as Feed | null,
    social: null as Feed | null,
    pending: null as { edgeId: string }[] | null,
    sent: [] as string[],
    settle: { yes: () => {}, no: () => {} },
  };
  const send = (what: string) => (edgeId: string) => {
    answers.sent.push(`${what} ${edgeId}`);
    return new Promise<void>((resolve, reject) => {
      answers.settle = { yes: resolve, no: () => reject(new Error("offline")) };
    });
  };
  const hook = hookHarness(
    "src/lib/social/use-notification-center.ts",
    "useNotificationCenter",
    {
      "@/lib/theme-auth": { currentAuthor: () => answers.author, subscribeAuthor: nothing },
      "./friends": {
        acceptFriend: send("accept"),
        declineFriend: send("decline"),
        fetchPendingRequests: async () => {
          if (!answers.pending) throw new Error("offline");
          return answers.pending;
        },
      },
      "./notifications": {
        fetchAllNotifications: async () => ({ theme: answers.theme, social: answers.social }),
        markAllNotificationsRead: async () => {},
      },
      "./dismissed-notifications": { isDismissed: () => false, subscribeDismissed: () => nothing },
      "./unread-bridge": { setUnreadCount: nothing },
      "@/lib/profiles": { useProfiles: () => ({ activeId: "p" }) },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/hooks/use-source-alerts": { useSourceAlerts: () => ({ notices: [], watches: [] }) },
      "@/lib/games/source-alerts": { markSourceAlertsRead: nothing },
      "@/lib/notice-center/notice-store": { useLocalNotices: () => [] },
      "./notification-preferences": {
        bellNotificationEnabled: () => true,
        hydrateBellPreferences: async () => {},
        useBellPreferences: () => ({ friend_requests: true }),
      },
    },
    {
      window: { setInterval: () => 0, clearInterval: nothing },
      document: { hidden: false, addEventListener: nothing, removeEventListener: nothing },
    },
  );
  const look = () => {
    const now = hook.render();
    return {
      ids: now.items.map((n: { id: string }) => n.id).sort(),
      unread: now.unread,
      pending: now.pending.length,
      badge: now.badge,
    };
  };
  const check = async () => {
    await hook.render().refresh();
    return look();
  };
  return { answers, hook, look, check };
}

test("a check that fails keeps what each service said last", async () => {
  const { answers, look, check } = center();
  answers.theme = { items: [notice("t:1")], unread: 1 };
  answers.social = { items: [notice("s:1")], unread: 1 };
  answers.pending = [{ edgeId: "e" }];
  look();
  await flushPromises();
  const all = { ids: ["s:1", "t:1"], unread: 2, pending: 1, badge: 3 };
  assert.deepEqual(look(), all);

  answers.theme = answers.social = answers.pending = null;
  assert.deepEqual(await check(), all);

  // One answers, the others do not.
  answers.social = { items: [], unread: 0 };
  assert.deepEqual(await check(), { ids: ["t:1"], unread: 1, pending: 1, badge: 2 });
  answers.pending = [];
  assert.deepEqual(await check(), { ids: ["t:1"], unread: 1, pending: 0, badge: 1 });
});

test("read notices stay read when the next check fails, and signing out clears them", async () => {
  const { answers, hook, look, check } = center();
  answers.theme = { items: [notice("t:1")], unread: 1 };
  look();
  await flushPromises();
  await hook.render().markRead();
  answers.theme = null;
  assert.equal((await check()).unread, 0);
  answers.author = null;
  look();
  assert.deepEqual(look(), { ids: [], unread: 0, pending: 0, badge: 0 });
});

test("a friend request stays until its answer arrives, and one that fails says so", async () => {
  const { answers, hook, look } = center();
  answers.pending = [{ edgeId: "a" }, { edgeId: "b" }];
  look();
  await flushPromises();
  const requests = () => {
    const now = hook.render();
    return {
      shown: now.pending.map((p: { edgeId: string }) => p.edgeId),
      busy: [...now.answering],
      failed: [...now.unanswered],
    };
  };

  const first = hook.render().accept("a");
  void hook.render().accept("a");
  void hook.render().decline("a");
  assert.deepEqual(answers.sent, ["accept a"], "one answer at a time");
  assert.deepEqual(requests(), { shown: ["a", "b"], busy: ["a"], failed: [] });
  answers.settle.no();
  await first;
  await flushPromises();
  assert.deepEqual(requests(), { shown: ["a", "b"], busy: [], failed: ["a"] });

  const again = hook.render().decline("a");
  assert.deepEqual(requests(), { shown: ["a", "b"], busy: ["a"], failed: [] });
  answers.pending = [{ edgeId: "b" }];
  answers.settle.yes();
  await again;
  await flushPromises();
  assert.deepEqual(answers.sent, ["accept a", "decline a"]);
  assert.deepEqual(requests(), { shown: ["b"], busy: [], failed: [] });
});
