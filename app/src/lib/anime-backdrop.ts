import { lruSet } from "@/lib/cache";
import type { Meta } from "@/lib/cinemeta";
import { registerCache } from "@/lib/memory-profiler";
import { registerEvictable } from "@/lib/maintenance";
import { anilistArtById, anilistArtByMalId } from "@/lib/anilist/browse";
import { anilistFranchise } from "@/lib/anilist/relations";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { animeArtworkKind, isDerivedAnimeFormat } from "@/lib/providers/anime-format";
import { kitsuToAnilist } from "@/lib/providers/anime-mapping";
import { resolveExternalKitsuId } from "@/lib/providers/anime-entry";
import { stripFranchiseSuffix } from "@/lib/providers/jikan";
import { kitsuCoverImage, parseKitsuId } from "@/lib/providers/kitsu";
import { staticHeroArt } from "@/lib/providers/anime-hero-art-static";
import { tmdbAnimeLogo } from "@/lib/providers/tmdb";
import { fetchTvdbArtwork } from "@/lib/providers/tvdb-proxy";

const CACHE_MAX = 600;

export type HeroArt = { background?: string; logo?: string };

const cache = new Map<string, HeroArt>();
const inflight = new Map<string, Promise<HeroArt>>();

registerCache("anime:heroart", () => cache.size);
registerEvictable("anime-heroart", (aggressive) => {
  if (aggressive) cache.clear();
});

const isAnimeId = (id: string) => /^(kitsu|mal|anilist|anidb):/.test(id);

export async function resolveHeroArt(tmdbKey: string, meta: Meta): Promise<HeroArt> {
  if (!isAnimeId(meta.id)) return { background: meta.background ?? meta.poster, logo: meta.logo };
  const kind = animeArtworkKind(meta);
  const key = `${kind}:${meta.id}`;
  // The pages share what was found. What a title falls back to is its own, and is never kept: a
  // lookup that failed once would leave the small poster on every page until the app closes.
  const own = (art: HeroArt): HeroArt =>
    art.background ? art : { ...art, background: meta.background ?? meta.poster };
  const hit = cache.get(key);
  if (hit) return hit;
  const existing = inflight.get(key);
  if (existing) return own(await existing);
  const p = (async (): Promise<HeroArt> => {
    const stat = await staticHeroArt(meta.id, kind).catch(() => undefined);
    const art: HeroArt = stat?.bg
      ? { background: stat.bg, logo: stat.logo ?? meta.logo }
      : await computeArt(tmdbKey, meta).then((c) => ({
          background: c.background,
          logo: stat?.logo ?? c.logo,
        }));
    if (art.background) lruSet(cache, key, art, CACHE_MAX);
    return art;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return own(await p);
}

export async function resolveHeroBackdrop(
  tmdbKey: string,
  meta: Meta,
): Promise<string | undefined> {
  return (await resolveHeroArt(tmdbKey, meta)).background;
}

/** "Name Season 2", but not "Name (2019)": a year at the end tells a remake apart. */
function isLaterSeason(name?: string): boolean {
  const letters = (text: string) => text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const bare = (name ?? "").replace(/\s*\(?(?:19|20)\d{2}\)?\s*$/, "");
  return letters(stripFranchiseSuffix(bare)) !== letters(bare);
}

/** The art that was found; no background when there is none, never the title's own poster. */
async function computeArt(tmdbKey: string, meta: Meta): Promise<HeroArt> {
  const akm = await animeKitsuMeta(meta.id).catch(() => null);
  const kind = animeArtworkKind(meta);
  const year = /\d{4}/.exec(akm?.releaseInfo ?? meta.releaseInfo ?? "")?.[0];
  const names = [
    ...new Set(
      [
        kind === "movie" ? meta.name : stripFranchiseSuffix(meta.name ?? ""),
        kind === "tv" ? stripFranchiseSuffix(akm?.name ?? "") : undefined,
        akm?.name ?? "",
      ].filter((name): name is string => !!name),
    ),
  ];
  // TMDB keeps the seasons of a show together under the year of the first one.
  const laterSeason = kind === "tv" && [meta.name, akm?.name].some((name) => isLaterSeason(name));
  const malId = meta.id.startsWith("mal:")
    ? Number(meta.id.split(":")[1]) || null
    : (meta.malId ?? null);
  let kitsuId = parseKitsuId(meta.id);
  if (kitsuId == null && malId != null) {
    kitsuId = await resolveExternalKitsuId(`mal:${malId}`);
  }

  const derived = isDerivedAnimeFormat(meta.animeFormat);
  const tvdbArt = await fetchTvdbArtwork({ kind, kitsuId }).catch(() => null);
  let logo = derived ? undefined : (tvdbArt?.clearLogos[0] ?? akm?.logo ?? undefined);

  const background = await (async (): Promise<string | undefined> => {
    if (tvdbArt?.backgrounds[0]) return tvdbArt.backgrounds[0];
    if (tmdbKey) {
      for (const n of names) {
        const hit = await tmdbAnimeLogo(tmdbKey, n, year, kind, {
          exact: kind === "movie",
          sure: laterSeason ? "season" : "year",
        }).catch(() => null);
        if (hit?.backdrop) {
          if (!logo && !derived && hit.logo) logo = hit.logo;
          return hit.backdrop;
        }
      }
    }
    if (kitsuId != null) {
      const cover = await kitsuCoverImage(kitsuId).catch(() => null);
      if (cover) return cover;
    }
    let anilistId = meta.id.startsWith("anilist:") ? Number(meta.id.split(":")[1]) || null : null;
    if (anilistId == null && kitsuId != null) {
      anilistId = await kitsuToAnilist(kitsuId).catch(() => null);
    }
    if (anilistId == null && malId != null) {
      const art = await anilistArtByMalId(malId);
      if (art.banner) return art.banner;
      anilistId = art.id ?? null;
    }
    if (anilistId != null) {
      const art = await anilistArtById(anilistId).catch(() => null);
      if (art?.banner) return art.banner;
      if (kind === "movie") return akm?.background;
      const fam = await anilistFranchise(anilistId).catch(() => []);
      const rooted = fam
        .filter((n) => !n.upcoming)
        .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
      const rootBanner = rooted.find((n) => n.banner)?.banner;
      if (rootBanner) return rootBanner;
      for (const n of rooted.slice(0, 2)) {
        const rootKitsu = await resolveExternalKitsuId(`anilist:${n.id}`);
        if (rootKitsu == null) continue;
        const rootMeta = await animeKitsuMeta(`kitsu:${rootKitsu}`).catch(() => null);
        if (rootMeta?.background) return rootMeta.background;
      }
    }
    return undefined;
  })();

  if (!logo && tmdbKey && (akm?.name || names[0])) {
    const hit = derived
      ? await tmdbAnimeLogo(tmdbKey, meta.name, year, kind, { exact: true }).catch(() => null)
      : await tmdbAnimeLogo(tmdbKey, akm?.name ?? names[0], year, kind, {
          exact: kind === "movie",
        }).catch(() => null);
    if (hit?.logo) logo = hit.logo;
  }

  return { background, logo };
}
