import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useWhoIsHere } from "@/lib/child-open";
import type { Meta } from "@/lib/cinemeta";
import { useSettings } from "@/lib/settings";
import { owner } from "./met-now";
import { checkTitle, levelMap, onLevels, type Checked, type LevelMap } from "./levels";

type Title = Pick<Meta, "id" | "type" | "name" | "poster" | "background" | "addonOrigin">;
export type CheckState = Checked | "checking";

/** What came of looking at titles, for as long as Pier is open. A title that was done has a level. */
const checked = new Map<string, CheckState>();
const watchers = new Set<() => void>();
const say = (key: string, state: CheckState) => {
  checked.set(key, state);
  for (const watcher of watchers) watcher();
};

/** One subtitle search at a time, also when two pages ask. */
let queue: Promise<unknown> = Promise.resolve();

export function useLevelChecks(lang: string) {
  const who = useWhoIsHere();
  const { settings } = useSettings();
  const { authKey } = useAuth();
  const [, redraw] = useState(0);
  useEffect(() => {
    const watcher = () => redraw((n) => n + 1);
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  }, []);
  const keyOf = (id: string) => `${who}\n${lang}\n${id}`;
  const check = (title: Title, wanted: () => boolean = () => true) => {
    const key = keyOf(title.id);
    if (checked.get(key) === "checking") return queue;
    const before = checked.get(key);
    const whose = owner();
    say(key, "checking");
    queue = queue.then(async () => {
      // Nothing asked for by one person is looked up for the next one.
      if (wanted() && owner() === whose) say(key, await checkTitle(title, lang, settings, authKey));
      else if (before) say(key, before);
      else {
        checked.delete(key);
        for (const watcher of watchers) watcher();
      }
    });
    return queue;
  };
  return { stateOf: (id: string) => checked.get(keyOf(id)), check };
}

type Read = { of: string; map: LevelMap | null; failed?: boolean };

/** The level map, read again when something was counted or `awake` turns true. */
export function useLevelMap(lang: string | null, ids?: readonly string[], awake = true) {
  const who = useWhoIsHere();
  const only = ids?.join("\n");
  const of = `${who}\n${lang}\n${only ?? ""}`;
  const [read, setRead] = useState<Read>({ of, map: null });
  const [again, setAgain] = useState(0);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  useEffect(() => onLevels(retry), [retry]);
  useEffect(() => {
    if (!lang || !awake) return;
    let here = true;
    levelMap(lang, only === undefined ? undefined : only.split("\n"))
      .then((map) => here && setRead({ of, map }))
      .catch((error) => {
        console.warn("[subling] the levels could not be read", error);
        if (here) setRead({ of, map: null, failed: true });
      });
    return () => void (here = false);
  }, [lang, only, of, again, awake]);
  const now = read.of === of ? read : { of, map: null, failed: false };
  return { map: now.map, failed: !!now.failed, retry };
}
