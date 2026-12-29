import type { Addon } from "@/lib/addons";
import type { PlayerBridge } from "@/lib/player/bridge";
import type { Settings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";
import { markAddedSub } from "./added-subs";
import { isGeneratedLangLabel, langScore, languageName, normalizeLang } from "./language";
import {
  releaseOf,
  subtitleLoadMetadataOf,
  subtitleStreamDescriptor,
  subtitleTitleOf,
} from "./provider-label";
import {
  compareSubtitleMatch,
  rankSubtitleCandidates,
  searchSubtitles,
  streamMatchDetail,
  type StreamHints,
} from "./search";
import type { GeneratedSubtitleGroup, SubResult } from "./types";
import {
  prepareRankedSubtitleCandidates,
  prepareSubtitle,
  type PreparedCandidateResult,
  type PreparedSubtitle,
} from "./prepare";
import {
  choosePreparedCandidate,
  orderPreparedCandidates,
  preparedCandidateAutoSelectionEligible,
  preflightPreparedCandidates,
  type CandidatePreflightProbe,
  type PreparedSubtitlePreflight,
  type SubtitleTimingStatus,
} from "./candidate-preflight";
import { subtitleTrackDownloadHeaders } from "./provider-auth";
import {
  discardPreparedSubtitle,
  registerPreparedSubtitle,
  takePreparedSubtitleCleanup,
} from "./prepared-registry";
import { releaseCompatibilityPercent, subtitleConfidenceRank } from "./release-match";
import { isSafeProviderSubtitleUrl } from "./provider-url";
import { SUBTITLE_PROVIDER_TIMEOUT_MS } from "./autoload";

const EXTRA_TRACKS_PER_LANGUAGE = 15;
const DEEP_EXTRA_TRACKS = 15;
const DEEP_TIMEOUT_MS = 20_000;
const BUILT_IN_TIMEOUT_MS = 12_000;
const BUILT_IN_EAGER_LIMIT_PER_LANGUAGE = 1;
const AUTO_SELECTION_CANDIDATE_LIMIT = 3;
/** After this long the best subtitle found so far is shown, also when no source knew the release. */
const EARLY_SETTLE_MS = 4_000;
const EARLY_TRIES = 3;
/** More to try, one after the other, when none of the best ones can be used. */
const FALLBACK_TRIES = 6;
const PROGRESSIVE_TRACKS_PER_LANGUAGE = 15;
const PROGRESSIVE_PREVIEW_TRACKS_PER_LANGUAGE =
  EXTRA_TRACKS_PER_LANGUAGE - AUTO_SELECTION_CANDIDATE_LIMIT;
const SUBTITLE_ADD_CONCURRENCY = 4;
const ON_DEMAND_SOURCES = new Set<SubResult["source"]>([
  "podnapisi",
  "subdl",
  "gestdown",
  "subsource",
]);

/** Same-origin subtitles of a user-installed local addon bypass the public-only filter. */
export const isAllowedSubtitleUrl = (result: SubResult) =>
  result.localTrusted === true || isSafeProviderSubtitleUrl(result.url);

export type SubFetchParams = {
  bridge: PlayerBridge;
  src: PlayerSrc;
  settings: Settings;
  addons: Addon[];
  langs: string[];
  searchImdbId: string | null | undefined;
  candidateIds: string[];
  season?: number;
  episode?: number;
  videoHash?: string;
  videoSize?: number;
  durationSec?: number;
  /** Query live audio selection when preflight begins, not at provider-search startup. */
  getAudioMap?: () => string | undefined;
  deep?: boolean;
  autoSelect?: boolean;
  shouldAutoSelect?: (language?: string) => boolean;
  /** Called the moment one is on screen, while other sources can still be answering. */
  onSelected?: (result: SubResult) => void;
  /** What an earlier search for this video put on screen: only a clearly better one replaces it. */
  incumbent?: () => SubResult | null;
  providers?: {
    opensubtitles?: boolean;
    wyzie?: boolean;
    addons?: boolean;
    extras?: boolean;
  };
  skipUrls?: Set<string>;
  isActive: () => boolean;
};

export type SubFetchResult = {
  added: number;
  found: number;
  hints: StreamHints;
  selected: SubResult | null;
  /** Generated translation offers found in this search (e.g. "Make Hindi"). */
  generated: GeneratedSubtitleGroup[];
};

/**
 * Detect addon entries whose "language" is really a generated label (a translating
 * addon's "Make <language>") rather than a language code. A language code is a single
 * token; a display label contains whitespace. Real unknown codes ("spl") are ignored.
 */
export function collectGeneratedSubtitleGroups(
  results: readonly SubResult[],
): GeneratedSubtitleGroup[] {
  const byKey = new Map<string, GeneratedSubtitleGroup>();
  for (const result of results) {
    if (result.source !== "addon") continue;
    if (!isGeneratedLangLabel(result.lang)) continue;
    const lang = result.lang.trim();
    const key = languageName(lang);
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byKey.set(key, {
        key,
        label: lang
          .split(/\s+/)
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(" "),
        count: 1,
      });
    }
  }
  return [...byKey.values()];
}

export type SubtitleFetchDependencies = {
  search?: typeof searchSubtitles;
  prepare?: typeof prepareSubtitle;
  preflightProbe?: CandidatePreflightProbe;
  earlySettleMs?: number;
};

const certainty = (result: SubResult, hints: StreamHints): number => {
  if (result.hash === "moviehash") return subtitleConfidenceRank("exact") + 1;
  const local = subtitleConfidenceRank(streamMatchDetail(result, hints).confidence);
  const said = result.providerMatch?.confidence;
  return said === "exact" || said === "high" ? Math.max(local, subtitleConfidenceRank(said)) : local;
};

/** Worth taking the subtitle on screen away for. A little better is not. */
export function clearlyBetterSubtitle(
  next: { result: SubResult; timing?: SubtitleTimingStatus },
  now: { result: SubResult; timing?: SubtitleTimingStatus },
  langs: string[],
  hints: StreamHints,
): boolean {
  const language = langScore(next.result.lang, langs) - langScore(now.result.lang, langs);
  if (language !== 0) return language > 0;
  if (now.timing === "aligned") return false;
  if (now.timing === "different-cut" || now.timing === "invalid") return true;
  if (next.timing === "aligned") return now.timing === "fixed-offset" || now.timing === "drifting";
  const sure = certainty(next.result, hints);
  return sure >= subtitleConfidenceRank("high") && sure > certainty(now.result, hints);
}

export function streamHintsOf(src: PlayerSrc): StreamHints {
  return {
    release: src.streamRef?.title ?? src.streamRef?.parsedTitle ?? null,
    source: src.streamRef?.source ?? null,
    resolution: src.streamRef?.resolution ?? null,
    season: src.episode?.imdbSeason ?? src.episode?.season ?? null,
    episode: src.episode?.imdbEpisode ?? src.episode?.episode ?? null,
  };
}

export function extraCtx(settings: Settings, deep: boolean, hashOnly: boolean) {
  const enabled = settings.subProvidersEnabled ?? {};
  const wantSubdl = enabled.subdl === true && !!settings.subdlApiKey;
  const wantSubsource = enabled.subsource === true && !!settings.subsourceApiKey;
  return {
    userAgent: "Harbor",
    netAllowed: true,
    subdlApiKey: settings.subdlApiKey || null,
    subsourceApiKey: settings.subsourceApiKey || null,
    enabled: hashOnly
      ? { podnapisi: true, gestdown: false, subdl: false, subsource: false }
      : // Podnapisi's address is gone; Gestdown (series only) needs no key.
        { podnapisi: false, gestdown: true, subdl: wantSubdl, subsource: wantSubsource },
    bypassCache: deep,
    timeoutMs: deep ? DEEP_TIMEOUT_MS : BUILT_IN_TIMEOUT_MS,
  };
}

function limitEagerProviderDownloads(list: SubResult[], consumed: Set<SubResult>): SubResult[] {
  const counts = new Map<string, number>();
  const keyOf = (result: SubResult) => `${result.source}:${normalizeLang(result.lang) || "und"}`;
  for (const result of consumed) {
    if (!ON_DEMAND_SOURCES.has(result.source)) continue;
    const key = keyOf(result);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return list.filter((result) => {
    if (!ON_DEMAND_SOURCES.has(result.source)) return true;
    const key = keyOf(result);
    const count = counts.get(key) ?? 0;
    if (count >= BUILT_IN_EAGER_LIMIT_PER_LANGUAGE) return false;
    counts.set(key, count + 1);
    return true;
  });
}

function spreadBySource(list: SubResult[], skip: Set<SubResult>, limit: number): SubResult[] {
  const key = (r: SubResult) => (r.source === "addon" ? `addon:${r.title ?? ""}` : r.source);
  const pool = new Map<string, SubResult[]>();
  for (const r of list) {
    if (skip.has(r)) continue;
    const k = key(r);
    const arr = pool.get(k) ?? [];
    arr.push(r);
    pool.set(k, arr);
  }
  const out: SubResult[] = [];
  for (let depth = 0; out.length < limit; depth++) {
    let progressed = false;
    for (const arr of pool.values()) {
      const item = arr[depth];
      if (!item) continue;
      progressed = true;
      out.push(item);
      if (out.length >= limit) break;
    }
    if (!progressed) break;
  }
  return out;
}

function spreadBySourcePerLanguage(
  list: SubResult[],
  skip: Set<SubResult>,
  limit: number,
): SubResult[] {
  const groups = new Map<string, SubResult[]>();
  for (const result of list) {
    const key = normalizeLang(result.lang) || "und";
    const group = groups.get(key) ?? [];
    group.push(result);
    groups.set(key, group);
  }
  const out: SubResult[] = [];
  for (const group of groups.values()) {
    const consumed = group.filter((result) => skip.has(result)).length;
    out.push(...spreadBySource(group, skip, Math.max(0, limit - consumed)));
  }
  return out;
}

export async function fetchSubtitlesIntoPlayer(
  p: SubFetchParams,
  dependencies: SubtitleFetchDependencies = {},
): Promise<SubFetchResult> {
  const deep = p.deep === true;
  const enabled = p.settings.subProvidersEnabled ?? {};
  const hints = streamHintsOf(p.src);
  const consumed = new Set<SubResult>();
  const previewed = new Set<string>();
  const attemptedUrls = new Set(p.skipUrls ?? []);
  let selected: SubResult | null = null;
  let added = 0;
  const maySelect = (language?: string) =>
    p.autoSelect !== false && (p.shouldAutoSelect?.(language) ?? true);
  const select = (result: SubResult) => {
    selected = result;
    p.onSelected?.(result);
  };

  const meta = (r: SubResult) => {
    const match = streamMatchDetail(r, hints);
    return {
      ...subtitleLoadMetadataOf(r),
      matchScore: match.score,
      matchConfidence: match.confidence,
      matchReasons: match.reasons,
    };
  };

  const rankedResults = (results: SubResult[]) =>
    results
      .filter(isAllowedSubtitleUrl)
      // A generated translation offer ("Make Hindi") is an on-demand action, not a
      // file: it is listed in the panel but only an explicit pick may start it.
      .filter((r) => !isGeneratedLangLabel(r.lang))
      .filter((r) => langScore(r.lang ?? "", p.langs) >= 0)
      .sort((a, b) => {
        const language = langScore(b.lang ?? "", p.langs) - langScore(a.lang ?? "", p.langs);
        return language !== 0 ? language : compareSubtitleMatch(a, b, hints);
      });
  // OpenSubtitles is built in and also comes as an add-on: the same file is taken once.
  const oncePerFile = (results: SubResult[]) => {
    const seen = new Set<string>();
    return results.filter((result) => !seen.has(result.url) && !!seen.add(result.url));
  };
  const addToPlayer = async (...args: Parameters<PlayerBridge["addSubtitle"]>) => {
    try {
      return (await p.bridge.addSubtitle(...args)) === true;
    } catch {
      return false;
    }
  };
  const rankedFresh = (results: SubResult[]) =>
    rankedResults(results).filter((r) => !attemptedUrls.has(r.url));

  const addCandidates = async (candidates: SubResult[]) => {
    const claimed = candidates.filter((result) => {
      if (attemptedUrls.has(result.url)) return false;
      attemptedUrls.add(result.url);
      return true;
    });
    let cursor = 0;
    const worker = async () => {
      while (p.isActive()) {
        const result = claimed[cursor++];
        if (!result) return;
        const ok = await addToPlayer(
          result.url,
          result.lang,
          subtitleTitleOf(result),
          false,
          meta(result),
        );
        if (!p.isActive()) return;
        if (!ok) continue;
        markAddedSub(result.url);
        consumed.add(result);
        previewed.add(result.url);
        added++;
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(SUBTITLE_ADD_CONCURRENCY, claimed.length) }, async () =>
        worker(),
      ),
    );
  };

  /** Sources that count every download give one file or two by themselves, not one after the other. */
  const withinDailyLimits = (results: SubResult[]) => {
    const fresh = results.filter((result) => !attemptedUrls.has(result.url));
    return limitEagerProviderDownloads(fresh, new Set([...consumed, ...triedOnDemand]));
  };

  type Item = PreparedSubtitlePreflight<SubResult>;
  type Prepared = PreparedCandidateResult<SubResult>;
  const tried = new Set<string>();
  const triedOnDemand = new Set<SubResult>();
  const kept = new Set<PreparedSubtitle>();
  const unmeasured: CandidatePreflightProbe = async () => ({
    status: "unknown",
    reason: "not-supported",
  });

  const prepareAll = async (candidates: SubResult[]): Promise<Prepared[]> => {
    for (const result of candidates) {
      attemptedUrls.add(result.url);
      tried.add(result.url);
      if (ON_DEMAND_SOURCES.has(result.source)) triedOnDemand.add(result);
    }
    return await prepareRankedSubtitleCandidates(
      candidates,
      (result) =>
        (dependencies.prepare ?? prepareSubtitle)({
          url: result.url,
          format: result.format,
          encoding: result.encoding,
          language: result.lang,
          season: p.season,
          episode: p.episode,
          release: releaseOf(result) ?? hints.release ?? undefined,
          filename: result.rawFilename ?? subtitleStreamDescriptor(p.src.streamRef),
          durationSec: p.durationSec,
          allowLocalNetwork: result.localTrusted === true,
          requestHeaders: subtitleTrackDownloadHeaders(
            result.downloadAuth,
            result.url,
            result.localTrusted !== true,
          ),
        }),
      candidates.length,
    );
  };

  const preflight = (prepared: Prepared[], probe = dependencies.preflightProbe) =>
    preflightPreparedCandidates(
      prepared,
      {
        mediaUrl: p.src.url,
        headers: p.src.headers,
        durationSec: p.durationSec ?? 0,
        audioMap: p.getAudioMap?.(),
      },
      {
        probe,
        compatibilityPercent: (result) => {
          const match = streamMatchDetail(result, hints);
          return releaseCompatibilityPercent(match.confidence, match.score);
        },
        releaseConfidence: (result) => streamMatchDetail(result, hints).confidence,
        reasons: (result) => [
          ...(result.providerMatch?.reasons ?? []).map((reason) => `Provider: ${reason}`),
          ...streamMatchDetail(result, hints).reasons.map((reason) => `Local: ${reason}`),
        ],
      },
    );

  /** Hands them to the player, best first. The first that may be shown is, unless a good one is already. */
  const load = async (items: Item[], shownTiming?: SubtitleTimingStatus) => {
    const rerankEntries = items.map((item) => ({
      item,
      candidate: { ...item.candidate, timingStatus: item.timingStatus },
    }));
    const itemByCandidate = new Map<SubResult, Item>(
      rerankEntries.map(({ item, candidate }) => [candidate, item]),
    );
    const selectionRank = new Map<Item, number>();
    rankSubtitleCandidates(
      rerankEntries.map(({ candidate }) => candidate),
      p.langs,
      hints,
    ).forEach((candidate, rank) => {
      const item = itemByCandidate.get(candidate);
      if (item) selectionRank.set(item, rank);
    });
    const rankOf = (item: Item) => selectionRank.get(item) ?? Number.MAX_SAFE_INTEGER;
    // The first language that has a usable one wins, however good one further down is.
    const languageOf = (item: Item) => langScore(item.candidate.lang, p.langs);
    const inLanguageOrder = orderPreparedCandidates(items, { rankOf }).sort(
      (a, b) => languageOf(b) - languageOf(a),
    );
    const preferred = choosePreparedCandidate(items, { rankOf });
    const before = selected ?? p.incumbent?.() ?? null;
    let chosen = false;
    for (const item of inLanguageOrder) {
      if (!p.isActive()) break;
      const autoSelectionEligible = preparedCandidateAutoSelectionEligible(item, {
        autoSelect: p.autoSelect !== false && !chosen,
        selectionLeaseValid: p.shouldAutoSelect?.(item.candidate.lang) ?? true,
      });
      const shouldSelect =
        !chosen &&
        preferred != null &&
        autoSelectionEligible &&
        (before == null ||
          clearlyBetterSubtitle(
            { result: item.candidate, timing: item.timingStatus },
            { result: before, timing: shownTiming },
            p.langs,
            hints,
          ));
      registerPreparedSubtitle(item.prepared);
      const itemMeta = {
        ...meta(item.candidate),
        format: item.prepared.format,
        encoding: item.prepared.encoding,
        archive: item.prepared.archive,
        rawFilename: item.prepared.rawFilename,
        prepared: true,
        autoSelectionEligible,
        originalUrl: item.candidate.url,
        timingStatus: item.timingStatus,
        timingMeasurementStatus: item.measurement.status,
        matchExplanation: item.explanation,
      };
      const ok = await addToPlayer(
        item.prepared.playableUrl,
        item.candidate.lang,
        subtitleTitleOf(item.candidate),
        shouldSelect,
        itemMeta,
        "automatic",
      );
      if (ok) {
        kept.add(item.prepared);
        markAddedSub(item.candidate.url);
        consumed.add(item.candidate);
        added++;
        if (shouldSelect) {
          chosen = true;
          select(item.candidate);
        }
      } else {
        takePreparedSubtitleCleanup(item.prepared.playableUrl)?.();
      }
    }
  };
  const discardUnused = (results: Prepared[]) => {
    for (const result of results) {
      if (result.status !== "prepared" || kept.has(result.prepared)) continue;
      takePreparedSubtitleCleanup(result.prepared.playableUrl)?.();
      discardPreparedSubtitle(result.prepared);
    }
  };

  // The first good one goes on screen while slower sources still answer. Only in the first
  // language: one further down the list waits until every source was heard.
  const early: { result: Prepared | null } = { result: null };
  let earlyTries = 0;
  let earlyChain = Promise.resolve();
  let latest: SubResult[] = [];
  let settled = false;
  let searchDone = false;
  const firstLanguage = Math.max(...p.langs.map((lang) => langScore(lang, p.langs)), 0);
  const considerEarly = () => {
    if (deep) return;
    const pick = async () => {
      while (!early.result && !searchDone && earlyTries < EARLY_TRIES && p.isActive()) {
        const candidate = withinDailyLimits(rankSubtitleCandidates(latest, p.langs, hints)).find(
          (result) =>
            isAllowedSubtitleUrl(result) &&
            !attemptedUrls.has(result.url) &&
            !result.machineTranslated &&
            langScore(result.lang, p.langs) === firstLanguage &&
            (settled || certainty(result, hints) >= subtitleConfidenceRank("high")),
        );
        if (!candidate || p.incumbent?.() || !maySelect(candidate.lang)) return;
        earlyTries++;
        const one = await prepareAll([candidate]);
        await load(await preflight(one, unmeasured));
        discardUnused(one);
        const [result] = one;
        if (selected === candidate && result?.status === "prepared") early.result = result;
      }
    };
    earlyChain = earlyChain.then(pick).catch(() => {});
  };
  const settleTimer = setTimeout(() => {
    settled = true;
    considerEarly();
  }, dependencies.earlySettleMs ?? EARLY_SETTLE_MS);

  let progressiveQueue = Promise.resolve();
  const queuePartial = (partial: SubResult[]) => {
    latest = partial;
    considerEarly();
    progressiveQueue = progressiveQueue.then(async () => {
      if (!p.isActive()) return;
      const reservedForSelection = deep
        ? null
        : new Set(
            rankSubtitleCandidates(partial, p.langs, hints)
              .slice(0, AUTO_SELECTION_CANDIDATE_LIMIT)
              .map((result) => result.url),
          );
      const fresh = rankedFresh(partial).filter(
        (result) =>
          streamMatchDetail(result, hints).confidence !== "incompatible" &&
          !reservedForSelection?.has(result.url),
      );
      const eagerPool = limitEagerProviderDownloads(fresh, consumed);
      const candidates = spreadBySourcePerLanguage(
        eagerPool,
        consumed,
        deep ? PROGRESSIVE_TRACKS_PER_LANGUAGE : PROGRESSIVE_PREVIEW_TRACKS_PER_LANGUAGE,
      );
      await addCandidates(candidates);
    });
  };

  const wyzie = p.providers?.wyzie ?? enabled.wyzie === true;
  const searchedResults = await (dependencies.search ?? searchSubtitles)(
    {
      imdbId: p.searchImdbId ?? undefined,
      stremioId: p.src.meta.id,
      candidateIds: p.candidateIds,
      type: p.src.meta.type === "series" ? "series" : "movie",
      title: p.src.meta.name,
      season: p.season,
      episode: p.episode,
      langs: p.langs,
      videoHash: p.videoHash,
      videoSize: p.videoSize,
      filename: subtitleStreamDescriptor(p.src.streamRef),
    },
    {
      timeoutMs: deep ? DEEP_TIMEOUT_MS : SUBTITLE_PROVIDER_TIMEOUT_MS,
      providers: {
        wyzie,
        addons: p.providers?.addons ?? enabled.addons !== false,
        opensubtitles: p.providers?.opensubtitles ?? enabled.opensubtitles !== false,
      },
      wyzieApiKey: wyzie ? p.settings.wyzieApiKey || null : null,
      addons: p.addons,
      preferredLangs: p.langs,
      streamHints: hints,
      extra: p.providers?.extras === false ? undefined : extraCtx(p.settings, deep, !deep && !!p.videoHash),
      onPartial: queuePartial,
      reuse: !deep,
    },
  ).finally(() => clearTimeout(settleTimer));
  const results = searchedResults.filter(isAllowedSubtitleUrl);
  const generated = collectGeneratedSubtitleGroups(results);

  searchDone = true;
  await earlyChain;

  if (!p.isActive()) return { added: 0, found: results.length, hints, selected, generated };

  if (!deep) {
    const ranked = oncePerFile(rankSubtitleCandidates(results, p.langs, hints)).sort(
      (a, b) => langScore(b.lang, p.langs) - langScore(a.lang, p.langs),
    );
    const batch = await prepareAll(
      withinDailyLimits(ranked).slice(
        0,
        AUTO_SELECTION_CANDIDATE_LIMIT - (early.result ? 1 : 0),
      ),
    );
    // The one on screen is measured with the others: its timing decides whether it stays.
    const measured = batch.some((result) => result.status === "prepared")
      ? await preflight(early.result ? [early.result, ...batch] : batch)
      : [];
    const onScreen = measured.find((item) => item.candidate === early.result?.candidate);
    await load(
      measured.filter((item) => item !== onScreen),
      onScreen?.timingStatus,
    );
    discardUnused(batch);

    // The ones that only fill the menu do not hold up the one on screen.
    await progressiveQueue;
    const rest = ranked.filter((result) =>
      attemptedUrls.has(result.url) ? previewed.has(result.url) : true,
    );
    for (const result of rest.slice(0, FALLBACK_TRIES)) {
      if (selected || p.incumbent?.() || !p.isActive() || !maySelect(result.lang)) break;
      if (!previewed.has(result.url) && !withinDailyLimits([result]).length) continue;
      const one = await prepareAll([result]);
      const items = await preflight(one, unmeasured);
      if (previewed.has(result.url)) {
        // Its track is in the list already, only not as one that may be chosen by itself.
        const good = choosePreparedCandidate(items) != null;
        for (const item of one) if (item.status === "prepared") discardPreparedSubtitle(item.prepared);
        if (!good || !p.isActive() || !maySelect(result.lang)) continue;
        const ok = await addToPlayer(
          result.url,
          result.lang,
          subtitleTitleOf(result),
          true,
          { ...meta(result), autoSelectionEligible: true },
          "automatic",
        );
        if (ok) select(result);
        continue;
      }
      await load(items);
      discardUnused(one);
    }
  }

  const byPreferredLang = rankedResults(results).sort(
    (a, b) => langScore(b.lang ?? "", p.langs) - langScore(a.lang ?? "", p.langs),
  );
  await progressiveQueue;
  const eagerPool = limitEagerProviderDownloads(byPreferredLang, consumed);
  const extras = deep
    ? spreadBySource(eagerPool, consumed, DEEP_EXTRA_TRACKS)
    : spreadBySourcePerLanguage(eagerPool, consumed, EXTRA_TRACKS_PER_LANGUAGE);
  await addCandidates(extras);
  return { added, found: results.length, hints, selected, generated };
}
