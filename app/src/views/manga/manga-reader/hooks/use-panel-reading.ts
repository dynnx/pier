import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { hasPageWork } from "@/lib/manga/plugins/page-work";
import {
  panelStops,
  stopAt,
  stopPlaces,
  WHOLE,
  type PanelPlace,
  type Size,
} from "@/lib/manga/panels/camera";
import type { PagePanels } from "@/lib/manga/panels/find";
import { panelReader } from "@/lib/manga/panels/reader";
import { chapterImageBlob } from "../chapter-image-cache";
import { readBlob } from "../manga-upscale";
import { knownPageAspect } from "../reader-utils";
import type { MangaPage } from "../reader-types";

/** A press waits this long for a page that is on screen but not looked at yet. */
const PATIENCE_MS = 1200;
const AHEAD = [1, 2, -1];

type Args = {
  on: boolean;
  chapterKey: string;
  pages: MangaPage[];
  page: number;
  /** Past the last page, where the end of the chapter is shown. */
  complete: boolean;
  rtl: boolean;
  /** Where on the page to be, as a part of it from top to bottom. Kept by the reader. */
  place: PanelPlace | undefined;
  setPlace: Dispatch<SetStateAction<PanelPlace | undefined>>;
  nextPage: () => void;
  prevPage: () => void;
};

const keyOf = (chapterKey: string, index: number, page: MangaPage) =>
  `${chapterKey}:${index}|${page.url}`;

function look(key: string, page: MangaPage, now: boolean): Promise<PagePanels | null> {
  const read = () =>
    // The plain address of these is a scrambled picture.
    hasPageWork(page.url)
      ? chapterImageBlob(page.url, page.headers)
      : readBlob(page.url, page.headers, { priority: now ? "visible" : "near" });
  return panelReader.find(key, read, now);
}

/** Moves through the panels of single pages, and on to the next page after the last one. */
export function usePanelReading({
  on,
  chapterKey,
  pages,
  page,
  complete,
  rtl,
  place,
  setPlace,
  nextPage,
  prevPage,
}: Args) {
  const [screen, setScreen] = useState<Size>({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  // What could not be looked at is shown whole. Its picture may still come later.
  const [unclear, setUnclear] = useState<Record<string, true>>({});
  const [, looked] = useState(0);
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const current = pages[page];
  const key = current ? keyOf(chapterKey, page, current) : "";
  const found = on && key ? panelReader.known(key) : undefined;
  const waiting = on && !!key && !found && !unclear[key];
  const aspect = aspects[key] || (current && on ? knownPageAspect(current.url) : 0) || 1.5;

  const seen = useRef({ key: "", since: 0, tries: 0 });
  if (seen.current.key !== key) seen.current = { key, since: performance.now(), tries: 0 };

  useEffect(() => {
    if (!on || !current || found || unclear[key]) return;
    let alive = true;
    void look(key, current, true).then((result) => {
      if (!alive) return;
      if (result) looked((n) => n + 1);
      else setUnclear((held) => ({ ...held, [key]: true }));
    });
    return () => {
      alive = false;
    };
  }, [on, key, current, found, unclear]);

  const settled = on && !waiting;
  useEffect(() => {
    if (!settled) return;
    for (const step of AHEAD) {
      const next = pages[page + step];
      if (next?.url) void look(keyOf(chapterKey, page + step, next), next, false);
    }
  }, [settled, pages, page, chapterKey]);
  useEffect(() => () => panelReader.forgetQueue(), [chapterKey, on]);

  const size = useMemo<Size>(
    () =>
      found
        ? { width: found.width, height: found.height }
        : { width: 1000, height: Math.round(1000 * aspect) },
    [found, aspect],
  );
  // Two pages in one picture, in a chapter that is made of single ones.
  const spread =
    on &&
    size.height / size.width < 0.95 &&
    pages.some((other) => other !== current && knownPageAspect(other.url) > 1.1);
  const stops = useMemo(() => {
    if (!on || waiting || !screen.width) return [WHOLE];
    return panelStops({ ...size, boxes: found?.boxes ?? [] }, screen, rtl, spread);
  }, [on, waiting, screen, size, found, rtl, spread]);
  const places = useMemo(() => stopPlaces(stops), [stops]);
  const stop = stopAt(place?.page === page ? place.fraction : 0, places);

  // Two presses can come before the screen is drawn again.
  const live = useRef({ page, stop, stops });
  live.current = { page, stop, stops };

  const goTo = (next: number) => {
    live.current = { ...live.current, stop: next };
    setPlace({ page, fraction: places[next] });
  };

  const step = (dir: "next" | "prev") => {
    if (complete) {
      if (dir === "prev") setPlace({ page: pages.length - 1, fraction: 1 });
      (dir === "next" ? nextPage : prevPage)();
      return;
    }
    if (
      waiting &&
      (aspects[key] || knownPageAspect(current?.url ?? "")) &&
      performance.now() - seen.current.since < PATIENCE_MS
    )
      return;
    const at = live.current.page === page ? live.current.stop : stop;
    if (dir === "next") {
      if (at < stops.length - 1) goTo(at + 1);
      else {
        setPlace((held) => (held?.page === page + 1 ? undefined : held));
        nextPage();
      }
    } else if (at > 0) goTo(at - 1);
    else {
      if (page > 0) setPlace({ page: page - 1, fraction: 1 });
      prevPage();
    }
  };

  const held = useMemo<PanelPlace | undefined>(() => {
    if (!on || complete) return undefined;
    // Not looked at yet, so the place it was opened at still counts.
    if (waiting || !screen.width) return place?.page === page ? place : undefined;
    return places.length > 1 ? { page, fraction: places[stop] } : undefined;
  }, [on, complete, waiting, screen, place, page, stop, places]);

  return {
    on,
    step,
    stops,
    stop,
    size,
    screen,
    setScreen,
    waiting,
    zoom,
    setZoom: (next: number) => setZoom(Math.max(0.5, Math.min(3, Math.round(next * 100) / 100))),
    /** What to remember. Nothing for a page that is read whole. */
    place: held,
    atLastStop: !waiting && stop >= stops.length - 1,
    /** The picture is there, so a page that could not be looked at before gets another try. */
    onPicture: (value: number) => {
      if (aspects[key] !== value) setAspects((held) => ({ ...held, [key]: value }));
      if (!unclear[key] || seen.current.tries > 0) return;
      seen.current.tries += 1;
      setUnclear(({ [key]: _, ...rest }) => rest);
    },
  };
}

export type PanelReading = ReturnType<typeof usePanelReading>;
