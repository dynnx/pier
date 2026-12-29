import { useEffect } from "react";
import { onTitleTabs, restoreTitleTabs, titleTabsState, type TitleTab } from "./title-panel-store";

/**
 * The titles in the menu stay there after Pier was closed, on this computer and for this person
 * only. Another person has their own; what somebody else opened is never seen.
 */
const keyOf = (person: string) => `harbor.studio.titles.${person}`;
let person: string | null = null;

/** Only what the picture and the way back need; the page reads the rest again. */
export function packTabs(tabs: TitleTab[]): TitleTab[] {
  return tabs
    .filter((tab) => !tab.liveContext && tab.meta.id && tab.meta.type)
    .map(({ id, at, episodeHint, meta }) => ({
      id,
      at,
      episodeHint,
      meta: Object.fromEntries(
        Object.entries(meta).filter(
          ([, value]) => value != null && (typeof value !== "object" || JSON.stringify(value).length < 400),
        ),
      ) as TitleTab["meta"],
    }));
}

export function readTabs(raw: string | null): TitleTab[] {
  try {
    const list = JSON.parse(raw ?? "[]") as TitleTab[];
    return Array.isArray(list)
      ? list.filter((tab) => tab?.id && tab.meta?.id && tab.meta.type && typeof tab.meta.name === "string")
      : [];
  } catch {
    return [];
  }
}

function save() {
  if (person === null) return;
  try {
    const tabs = packTabs(titleTabsState().tabs);
    if (tabs.length === 0) localStorage.removeItem(keyOf(person));
    else localStorage.setItem(keyOf(person), JSON.stringify(tabs));
  } catch {
    // No room left: they stay for this time only.
  }
}

export function showTitlesOf(next: string) {
  if (person === next) return;
  const first = person === null;
  person = null;
  let kept: TitleTab[] = [];
  try {
    kept = readTabs(localStorage.getItem(keyOf(next)));
  } catch {
    // Nothing can be read here.
  }
  // Pier can open on a title, which is this person's too.
  const open = first ? titleTabsState() : undefined;
  restoreTitleTabs(kept, open);
  person = next;
  if (first) onTitleTabs(save);
}

export function useKeptTitles(of: string | null | undefined) {
  useEffect(() => {
    if (of) showTitlesOf(of);
  }, [of]);
}
