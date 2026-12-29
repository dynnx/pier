import { useEffect, useState } from "react";
import { authToken, captureSessionScope, currentAuthor } from "@/lib/theme-auth";
import { socialPatch } from "./client";

export type PresenceStatus = "online" | "away" | "dnd" | "offline";

export const PRESENCE_ORDER: PresenceStatus[] = ["online", "away", "dnd", "offline"];

export const PRESENCE_META: Record<
  PresenceStatus,
  { label: string; help: string; dot: string; text: string }
> = {
  online: {
    label: "Online",
    help: "Active and reachable",
    dot: "bg-success",
    text: "text-success",
  },
  away: { label: "Away", help: "Idle for now", dot: "bg-accent", text: "text-accent" },
  dnd: {
    label: "Do not disturb",
    help: "Silence notifications",
    dot: "bg-danger",
    text: "text-danger",
  },
  offline: {
    label: "Appear offline",
    help: "Look offline to others",
    dot: "bg-ink-subtle",
    text: "text-ink-subtle",
  },
};

const KEY = "harbor.presence.status";
/** Whose Away the clock set on this device, kept so that a restart can still undo it. */
const CLOCK_KEY = "harbor.presence.away-by-clock";
const subs = new Set<() => void>();

function load(): PresenceStatus {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "online" || v === "away" || v === "dnd" || v === "offline") return v;
  } catch {
    /* ignore */
  }
  return "online";
}

let status: PresenceStatus = load();

export function currentStatus(): PresenceStatus {
  return status;
}

export function subscribeStatus(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

async function savePresence(next: PresenceStatus): Promise<void> {
  if (!authToken()) return;
  await socialPatch("/social/me/profile", { presence: next });
}

export function resolvePresence(value: unknown, online = false): PresenceStatus {
  if (value === "online" || value === "away" || value === "dnd" || value === "offline") {
    return value;
  }

  return online ? "online" : "offline";
}

export function presenceStatusLabel(value: PresenceStatus): string {
  return value === "offline" ? "Offline" : PRESENCE_META[value].label;
}

/** A saved availability preference alone does not establish a live connection. */
export function verifiedProfilePresence(
  profile: { online?: boolean; status?: unknown } | undefined,
): PresenceStatus | undefined {
  if (typeof profile?.online !== "boolean") return undefined;
  if (!profile.online || profile.status === "offline") return "offline";
  return profile.status === "away" || profile.status === "dnd" ? profile.status : "online";
}

function markClock(by: string | null): void {
  try {
    if (by) localStorage.setItem(CLOCK_KEY, by);
    else localStorage.removeItem(CLOCK_KEY);
  } catch {
    /* ignore */
  }
}

/** Whether this account's Away was set by the clock here, not chosen by the person. */
export function awayByClock(): boolean {
  try {
    const by = localStorage.getItem(CLOCK_KEY);
    return status === "away" && by !== null && by === (currentAuthor()?.id ?? "-");
  } catch {
    return false;
  }
}

/** Nobody touched this device for a while. A restart comes back online. */
export function setAwayByClock(): void {
  setStatus("away");
  markClock(currentAuthor()?.id ?? "-");
  try {
    localStorage.setItem(KEY, "online");
  } catch {
    /* ignore */
  }
}

export function setStatus(next: PresenceStatus): void {
  if (next === status) return;
  markClock(null);
  const previous = status;
  const isCurrent = captureSessionScope();
  status = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
  for (const fn of subs) fn();
  void savePresence(next).catch(() => {
    if (isCurrent() && status === next) receivePresenceStatus(previous);
  });
}

export function useMyPresence(): PresenceStatus {
  const [s, setS] = useState<PresenceStatus>(currentStatus);
  useEffect(() => subscribeStatus(() => setS(currentStatus())), []);
  return s;
}

/** Apply the signed-in account's preference without writing it back to the server. */
export function receivePresenceStatus(next: PresenceStatus): void {
  if (next !== "away") markClock(null);
  if (status === next) return;
  status = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {}
  for (const listener of subs) listener();
}
