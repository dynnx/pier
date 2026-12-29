import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Meta } from "./cinemeta";
import { useKidLimit } from "./kids-age";
import {
  keepForKids,
  kidWord,
  leaveOutOld,
  openedForKid,
  openForKid,
  watchOpened,
  type KidWord,
} from "./kids-rating";
import { useProfiles } from "./profiles";
import { useSettings } from "./settings";

/** As they are for a grown-up. For a child only what `sift` leaves, and null while that is looked up. */
function useSifted<T>(
  all: T[],
  idOf: (one: T) => string,
  sift: (key: string, all: T[], age: number) => Promise<T[]>,
): T[] | null {
  const age = useKidLimit();
  const key = useSettings().settings.tmdbKey.trim();
  const wanted = `${key}|${age}|${all.map(idOf).join()}`;
  const [found, setFound] = useState<{ wanted: string; ids: Set<string> } | null>(null);
  const asks = age !== null && all.length > 0;
  useEffect(() => {
    if (!asks) return;
    let stopped = false;
    void sift(key, all, age).then((left) => {
      if (!stopped) setFound({ wanted, ids: new Set(left.map(idOf)) });
    });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, wanted]);
  return useMemo(() => {
    if (!asks) return all;
    return found?.wanted === wanted ? all.filter((one) => found.ids.has(idOf(one))) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, all, found, wanted]);
}

/** Titles Pier leads to: a child gets only those that suit their age. */
export const useKidTitles = (metas: Meta[]): Meta[] | null =>
  useSifted(metas, (meta) => meta.id, keepForKids);

/**
 * What was saved or watched: hidden from a child while it is known to be too old. It stays where it
 * is kept, and is back once the limit is raised.
 */
export const useWithoutOld = <T extends { key: string; meta: Meta; suggested?: boolean }>(
  all: T[],
): T[] | null => useSifted(all, (one) => one.key, leaveOutOld);

/**
 * Whether the open profile may see this title's page, and `open` for once the parent PIN was typed.
 * `undefined` while it is looked up. The PIN opens only an unknown rating, never one that is too old.
 */
export function useKidTitle(title: Pick<Meta, "id" | "type" | "genres">): {
  word: KidWord | undefined;
  open: () => void;
} {
  const age = useKidLimit();
  const profile = useProfiles().activeId ?? "";
  const key = useSettings().settings.tmdbKey.trim();
  const wanted = `${key}|${age}|${title.type}|${title.id}`;
  const [found, setFound] = useState<{ wanted: string; word: KidWord } | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (age === null) return;
    let stopped = false;
    void kidWord(key, title, age).then(({ word }) => {
      if (!stopped) setFound({ wanted, word });
    });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const open = () => {
    openForKid(profile, title);
    redraw((n) => n + 1);
  };
  const opened = useSyncExternalStore(watchOpened, () => openedForKid(profile, title));
  if (age === null) return { word: "fits", open };
  const word = found?.wanted === wanted ? found.word : undefined;
  return { word: word === "unknown" && opened ? "fits" : word, open };
}

/** Why a title stays shut, and what the child can do. */
export function kidShutReason(word: KidWord, withPin: boolean): string {
  if (word === "old") return "This one is for older viewers. Ask a grown-up to switch profiles.";
  return withPin
    ? "Pier doesn't know this title's age rating. Ask a grown-up to enter the parent PIN."
    : "Pier doesn't know this title's age rating. Ask a grown-up to switch profiles.";
}
