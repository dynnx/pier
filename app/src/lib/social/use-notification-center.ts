import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { acceptFriend, declineFriend, fetchPendingRequests, type PendingRequest } from "./friends";
import {
  fetchAllNotifications,
  markAllNotificationsRead,
  type CenterNotif,
  type NotificationFeed,
} from "./notifications";
import { dismissNotifs, isDismissed, subscribeDismissed } from "./dismissed-notifications";
import { setUnreadCount } from "./unread-bridge";
import { useProfiles } from "@/lib/profiles";
import { useT } from "@/lib/i18n";
import { useSourceAlerts } from "@/hooks/use-source-alerts";
import { markSourceAlertsRead } from "@/lib/games/source-alerts";
import { markNoticesRead, removeNotices, useLocalNotices } from "@/lib/notice-center/notice-store";
import {
  bellNotificationEnabled,
  hydrateBellPreferences,
  useBellPreferences,
} from "./notification-preferences";

const POLL_MS = 60000;
const NO_FEED: NotificationFeed = { items: [], unread: 0 };
const NO_FEEDS = { theme: NO_FEED, social: NO_FEED };
const NO_IDS: ReadonlySet<string> = new Set();
const withId = (ids: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> => {
  const next = new Set(ids);
  if (present) next.add(id);
  else next.delete(id);
  return next;
};
const allRead = (feed: NotificationFeed): NotificationFeed => ({
  items: feed.items.map((n) => ({ ...n, read: true })),
  unread: 0,
});

/** `includeLocal` adds the notices Harbor raised on this device (the Studio bell lists them). */
export function useNotificationCenter({ includeLocal = false }: { includeLocal?: boolean } = {}) {
  const { activeId } = useProfiles(),
    profile = activeId ?? "default",
    t = useT();
  const alerts = useSourceAlerts(profile);
  const author = useSyncExternalStore(subscribeAuthor, currentAuthor, currentAuthor);
  const authed = !!author;
  const preferences = useBellPreferences();
  const deviceNotices = useLocalNotices();
  const [feeds, setFeeds] = useState(NO_FEEDS);
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [answering, setAnswering] = useState<ReadonlySet<string>>(NO_IDS);
  const [unanswered, setUnanswered] = useState<ReadonlySet<string>>(NO_IDS);
  const answeringRef = useRef(NO_IDS);
  const acRef = useRef<AbortController | null>(null);

  const items = useMemo(() => [...feeds.theme.items, ...feeds.social.items], [feeds]);
  const unread = feeds.theme.unread + feeds.social.unread;

  const [, setDismTick] = useState(0);

  useEffect(() => subscribeDismissed(() => setDismTick((t) => t + 1)), []);

  const refresh = useCallback(async () => {
    if (!currentAuthor()) {
      setFeeds(NO_FEEDS);
      setPending([]);
      return;
    }
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    try {
      const [feed, reqs] = await Promise.all([
        fetchAllNotifications(ac.signal),
        fetchPendingRequests(ac.signal).catch(() => null),
      ]);
      if (ac.signal.aborted) return;
      // A service that did not answer keeps what it said last.
      setFeeds((prev) => ({
        theme: feed.theme ?? prev.theme,
        social: feed.social ?? prev.social,
      }));
      if (reqs) setPending(reqs);
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setFeeds(NO_FEEDS);
    setPending([]);
    setLoading(false);
    if (!authed) return;
    let disposed = false;
    void hydrateBellPreferences().then(() => {
      if (!disposed) void refresh();
    });
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void refresh();
    }, POLL_MS);
    const onVis = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      disposed = true;
      acRef.current?.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [authed, author?.id, profile, refresh]);

  const markRead = useCallback(async () => {
    try {
      if (preferences.game_sources) markSourceAlertsRead(profile);
    } catch {
      /* Keep unread local notices if storage cannot commit. */
    }
    if (includeLocal) markNoticesRead();
    if (!unread) return;
    setFeeds((prev) => ({ theme: allRead(prev.theme), social: allRead(prev.social) }));
    await markAllNotificationsRead();
  }, [unread, profile, preferences.game_sources, includeLocal]);

  /** The request stays, busy, until the server has the answer; one that fails can be given again. */
  const answer = useCallback(
    async (edgeId: string, send: (edgeId: string) => Promise<unknown>) => {
      if (answeringRef.current.has(edgeId)) return;
      const settle = (busy: boolean, failed: boolean) => {
        answeringRef.current = withId(answeringRef.current, edgeId, busy);
        setAnswering(answeringRef.current);
        setUnanswered((prev) => withId(prev, edgeId, failed));
      };
      settle(true, false);
      try {
        await send(edgeId);
        setPending((prev) => prev.filter((p) => p.edgeId !== edgeId));
        settle(false, false);
      } catch {
        settle(false, true);
      }
      void refresh();
    },
    [refresh],
  );
  const accept = useCallback((edgeId: string) => answer(edgeId, acceptFriend), [answer]);
  const decline = useCallback((edgeId: string) => answer(edgeId, declineFriend), [answer]);

  const dismiss = useCallback((id: string) => {
    if (id.startsWith("local:")) removeNotices([id]);
    else dismissNotifs([id]);
  }, []);

  const clearAll = useCallback(async () => {
    dismissNotifs([...items.map((n) => n.id), ...alerts.notices.map((notice) => notice.id)]);
    if (includeLocal) removeNotices(deviceNotices.map((notice) => notice.id));
    await markRead();
  }, [items, alerts.notices, markRead, includeLocal, deviceNotices]);

  const localItems: CenterNotif[] = alerts.notices.map((notice) => ({
    id: notice.id,
    source: "game",
    kind: "game-source-available",
    title: t("games.sourceAlerts.noticeTitle", { name: notice.game.name }),
    body: t("games.sourceAlerts.noticeBody", {
      source: notice.sourceName,
      title: notice.releaseTitle,
    }),
    cover: notice.game.adultContent ? undefined : notice.game.capsule,
    createdAt: notice.createdAt,
    read: notice.read,
    data: { profile, game: notice.game },
  }));
  const deviceItems: CenterNotif[] = includeLocal
    ? deviceNotices.map((notice) => ({
        id: notice.id,
        source: "local",
        kind: `local-${notice.kind}`,
        title: notice.title,
        body: notice.body,
        cover: notice.image,
        createdAt: notice.createdAt,
        read: notice.read,
        data: { deepLink: notice.deepLink, action: notice.action },
      }))
    : [];
  const visibleItems = [...items, ...localItems, ...deviceItems]
    .filter(
      (n) =>
        !isDismissed(n.id) &&
        n.kind !== "friend-request" &&
        bellNotificationEnabled(n, preferences),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  const unreadCount = visibleItems.filter((n) => !n.read).length;
  const visiblePending = preferences.friend_requests ? pending : [];
  const badge = unreadCount + visiblePending.length;

  useEffect(() => setUnreadCount(badge), [badge]);

  return {
    authed,
    accountId: author?.id,
    profile,
    hasLocal: alerts.watches.length > 0 || alerts.notices.length > 0 || deviceItems.length > 0,
    items: visibleItems,
    pending: visiblePending,
    unread: unreadCount,
    badge,
    loading,
    refresh,
    markRead,
    answering,
    unanswered,
    accept,
    decline,
    dismiss,
    clearAll,
  };
}
