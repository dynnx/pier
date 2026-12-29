import {
  freeLibraryFeed,
  FREE_LIBRARIES,
  type FreeLibraryKind,
} from "@/lib/ebook/free-libraries";
import { GUTENDEX_BASE } from "@/lib/ebook/gutendex";
import { CATALOGS, freeLibraryId } from "@/lib/ebook/sources";

/** Books a free library really has, for the covers at the top of Browse. */
export type LibraryCover = { id: string; title: string; cover: string };

const KEY = "harbor.addons.browse-covers.v1";
/** A library's front page hardly changes, so a week is new enough. */
export const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_COVERS = 14;
const WAIT_MS = 15_000;

type Kept = Partial<Record<FreeLibraryKind, { at: number; covers: LibraryCover[] }>>;

const isCover = (value: unknown): value is LibraryCover => {
  const one = value as LibraryCover | null;
  return (
    !!one &&
    typeof one === "object" &&
    typeof one.id === "string" &&
    typeof one.title === "string" &&
    typeof one.cover === "string" &&
    /^https?:/i.test(one.cover)
  );
};

function kept(): Kept {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Kept) : {};
  } catch {
    return {};
  }
}

/** The covers kept from last time, and whether they are due for another look. */
export function keptCovers(
  kind: FreeLibraryKind,
  now = Date.now(),
): { covers: LibraryCover[]; fresh: boolean } {
  const one = kept()[kind];
  const covers = Array.isArray(one?.covers) ? one.covers.filter(isCover) : [];
  const age = now - Number(one?.at);
  return { covers, fresh: covers.length > 0 && age >= 0 && age < FRESH_MS };
}

function keep(kind: FreeLibraryKind, covers: LibraryCover[], now: number): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...kept(), [kind]: { at: now, covers } }));
  } catch {
    // A full disk only means they are asked for again next time.
  }
}

type Load = (
  kind: FreeLibraryKind,
  signal: AbortSignal,
) => Promise<{ id: string; title: string; cover?: string }[]>;

const fromLibrary: Load = async (kind, signal) => {
  const feed = freeLibraryFeed({
    id: freeLibraryId(kind),
    name: FREE_LIBRARIES.find((one) => one.kind === kind)!.name,
    kind,
    location: kind === "gutendex" ? GUTENDEX_BASE : CATALOGS[kind].base,
  });
  return feed ? (await feed.load("", null, signal)).items : [];
};

/** Asks the library itself. Throws when it doesn't answer, or has no covers to show. */
export async function loadCovers(
  kind: FreeLibraryKind,
  signal: AbortSignal,
  load: Load = fromLibrary,
  now = Date.now(),
): Promise<LibraryCover[]> {
  const stop = new AbortController();
  const end = () => stop.abort();
  signal.addEventListener("abort", end);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const items = await Promise.race([
      load(kind, stop.signal),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => {
          end();
          fail(new Error("no answer"));
        }, WAIT_MS);
      }),
    ]);
    const seen = new Set<string>();
    const covers = items
      .map(({ id, title, cover }) => ({ id, title, cover }))
      .filter(isCover)
      .filter(({ cover }) => !seen.has(cover) && !!seen.add(cover))
      .slice(0, MAX_COVERS);
    if (!covers.length) throw new Error("no covers");
    keep(kind, covers, now);
    return covers;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
  }
}
