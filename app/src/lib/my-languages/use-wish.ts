import { useEffect, useMemo, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { resolveOriginalLanguage } from "@/lib/providers/original-language";
import { useSettings } from "@/lib/settings";
import type { Wish } from "./choose";
import { soundOf } from "./setting";

type Of = Pick<Meta, "id" | "type" | "originalLanguage">;
const found = new Map<string, string>();

/** The language a title was made in, as far as it was looked up already. */
export const knownOriginal = (meta: Pick<Meta, "id" | "originalLanguage">): string | undefined =>
  meta.originalLanguage || found.get(meta.id) || undefined;

/** What decides the order of the sources of a title, for the one who is watching. */
export function useWish(meta: Of, anime: boolean, only: string | null, ask = true): Wish {
  const { settings } = useSettings();
  const [, seen] = useState("");
  const original = knownOriginal(meta);
  const { tmdbKey, preferredLanguages, preferredAudioLangs, preferredSubLangs } = settings;
  const mine = useMemo(
    () => soundOf({ preferredLanguages, preferredAudioLangs, preferredSubLangs }, original),
    [preferredLanguages, preferredAudioLangs, preferredSubLangs, original],
  );
  const { id, type } = meta;
  useEffect(() => {
    if (!ask || original || anime) return;
    let on = true;
    void resolveOriginalLanguage({ meta: { id, type }, imdbId: null, tmdbKey }).then(
      (language) => {
        if (!language) return;
        if (found.size > 500) found.clear();
        found.set(id, language);
        if (on) seen(`${id}:${language}`);
      },
      () => {},
    );
    return () => {
      on = false;
    };
  }, [ask, original, anime, id, type, tmdbKey]);
  return useMemo(
    () => ({ mine, original, anime, voice: "none", only }),
    [mine, original, anime, only],
  );
}
