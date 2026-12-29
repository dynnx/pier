import { useMemo } from "react";
import { useActiveKid } from "@/lib/profiles";
import type { ScoredStream } from "@/lib/streams/types";
import { knownResolution } from "./modern/modern-rules";

/** What it is made from, in the words the lists use. */
const MADE_FROM: Partial<Record<ScoredStream["source"], string>> = {
  ...{ BluRay: "Blu-ray", REMUX: "Remux", Other: "" },
};

/**
 * A source as a child reads it: its picture, kind, sound, language and size. A file's name can hold
 * a group's or a website's, and what the add-on wrote its own or that of a debrid service.
 */
export function sourceForChild(stream: ScoredStream): ScoredStream {
  const kind = MADE_FROM[stream.source] ?? stream.source;
  const name = [knownResolution(stream), kind].filter(Boolean).join(" · ");
  return {
    ...stream,
    ...{ name, title: undefined, parsedTitle: name, description: undefined },
    ...{ behaviorHints: undefined, releaseGroup: null, releaseGroupNormalized: null },
    ...{ addonName: "", contributors: undefined, seeders: null, cached: {}, inLibrary: {} },
  };
}

/** What a row draws. Playing takes the source itself, never this one. */
export function useShownSource(stream: ScoredStream): { shown: ScoredStream; child: boolean } {
  const child = useActiveKid() !== null;
  const shown = useMemo(() => (child ? sourceForChild(stream) : stream), [child, stream]);
  return { shown, child };
}
