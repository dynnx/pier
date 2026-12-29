import { useEffect, useRef, useState, type ReactNode } from "react";
import { getBigPictureState, pushBigPicture, useBigPicture } from "@/lib/big-picture";
import type { Meta } from "@/lib/cinemeta";
import { titleOfFile } from "@/lib/kid-file-title";
import { holdStart } from "@/lib/kid-start";
import { viewingBegins } from "@/lib/kid-viewing";
import { useKidLimit } from "@/lib/kids-age";
import { localEntryToMeta, useLocalLibrary, useLocalLibraryReady } from "@/lib/local-library";
import { useKidTitle } from "@/lib/use-kids-rating";
import { useView, type PlayerSrc } from "@/lib/view";
import { forceBpMeta } from "@/views/big-picture/bp-focus-meta";

/** Channels, games and audiobooks have no rating. All else is a film or show, whoever numbered it. */
const NO_TITLE = /^(iptv|game|local:own):/;
/** Links, files and playlist films, known by their name only. Without a match nobody rated them. */
const BY_NAME = /^(url|magnet|torbox|vod|local):/;

/**
 * What is asked for: a file goes by the title it was surely matched with. `undefined` until that is
 * known, and null for what plays without a rating. `byName`: it has no page to start it from again.
 */
function useTitleOf(
  asked: Meta,
  src: PlayerSrc | undefined,
  kid: boolean,
): { title: Meta | null | undefined; byName: boolean } {
  const files = useLocalLibrary();
  const read = useLocalLibraryReady();
  const file = files.find((one) => asked.id === `local:${one.id}` || src?.url === one.path);
  const sure = file && !file.needsReview ? localEntryToMeta(file) : null;
  // The library may hold it under a title Pier only guessed.
  const meta: Meta =
    file && !sure
      ? { id: `local:${file.id}`, type: asked.type, name: file.filename, poster: asked.poster }
      : asked;
  const free = src?.isLive === true || NO_TITLE.test(meta.id);
  const waits =
    !read && (meta.id.startsWith("local:") || (kid && !!src && !/^https?:/.test(src.url)));
  const byName = !free && !waits && BY_NAME.test(meta.id) && !sure;
  const [match, setMatch] = useState<{ id: string; title: Meta } | null>(null);
  useEffect(() => {
    if (!kid || !byName) return;
    let stopped = false;
    void titleOfFile(meta)
      .catch(() => null)
      .then((title) => {
        if (!stopped) setMatch({ id: meta.id, title: title ?? meta });
      });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kid, byName, meta.id]);
  if (free) return { title: null, byName };
  if (waits) return { title: undefined, byName };
  if (byName) return { title: match?.id === meta.id ? match.title : undefined, byName };
  return { title: (meta.id.startsWith("local:") && sure) || meta, byName };
}

/**
 * Playing goes by the same limit as a title's page, however it was started: a link, the phone, a
 * saved place. What doesn't suit the child leads to that page, which says why. With `src`, what only
 * has a name starts again from there once the parent PIN is typed.
 */
export function KidPlayGate({
  meta: asked,
  src,
  children,
}: {
  meta: Meta;
  src?: PlayerSrc;
  children: ReactNode;
}) {
  const kid = useKidLimit() !== null;
  const { title, byName } = useTitleOf(asked, src, kid);
  const meta = title ?? asked;
  const said = useKidTitle(meta).word;
  const word = !kid || title === null ? "fits" : title ? said : undefined;
  const { exitPlayback, openMeta } = useView();
  const bigPicture = useBigPicture().active;
  // A film that runs isn't stopped while its rating is only looked up again.
  const [fitted, setFitted] = useState("");
  const shut = word === "old" || word === "unknown";
  const fits = word === "fits" || (!shut && fitted === asked.id);
  if (word === "fits" && fitted !== asked.id) setFitted(asked.id);
  if (shut && fitted) setFitted("");

  const begins = !!src && word === "fits";
  useEffect(() => {
    if (kid && begins) viewingBegins(asked.id, meta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kid, begins, asked.id, meta.id]);

  // A channel runs on in a child's profile only when it was started there.
  const wasKid = useRef(kid);
  useEffect(() => {
    if (kid && !wasKid.current && title === null) exitPlayback();
    wasKid.current = kid;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kid]);

  useEffect(() => {
    if (!shut) return;
    exitPlayback();
    holdStart(meta.id, byName && src ? src : null);
    if (!bigPicture) return openMeta(meta);
    const metaId = `${meta.type}:${meta.id}`;
    const top = getBigPictureState().stack.at(-1);
    if (top?.kind === "detail" && top.metaId === metaId) return;
    forceBpMeta(meta);
    pushBigPicture({ kind: "detail", metaId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shut, meta.id]);

  return fits ? <>{children}</> : null;
}
