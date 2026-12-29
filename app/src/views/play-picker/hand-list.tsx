import { AudioLines, HardDrive, Link2, Magnet, Newspaper, Wifi } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { VoiceIcon, VoiceMark } from "@/components/icons/voice-icons";
import { Play } from "@/components/icons/play-filled";
import { CopyLinkButton, resolveStreamLink } from "@/components/player/copy-link-button";
import { streamMark, useNowPlaying, type Voice } from "@/lib/anime-source";
import { useT } from "@/lib/i18n";
import type { LocalEntry } from "@/lib/local-library";
import { localFileName } from "@/lib/local-library/shown-name";
import type { Wish } from "@/lib/my-languages/choose";
import { spokenIn } from "@/lib/my-languages/spoken";
import { wordsOf } from "@/lib/streams/source-name";
import { originOf } from "@/lib/streams/source-origin";
import { voicesOf } from "@/lib/stream-voices";
import { useActiveKid } from "@/lib/profiles";
import type { ScoredStream } from "@/lib/streams/types";
import { useShownSource } from "./child-source";
import { FIRST_OF_GROUP, handGroups, languageOf, serversIn, type HandGroup } from "./hand-groups";
import { knownResolution, knownSize } from "./modern/modern-rules";
import { anyStreamCached, formatSize, streamSummaryParts } from "./picker-utils";
import { useRowIntent } from "./row-intent";

const KIND = {
  local: { icon: HardDrive, name: "Local library" },
  torrents: { icon: Magnet, name: "Torrent streaming" },
  online: { icon: Wifi, name: "Online streaming" },
  usenet: { icon: Newspaper, name: "Usenet" },
  unsure: { icon: Link2, name: "Source not stated" },
} as const;
/** What a row is, also where it stands with others: usenet and unsure ones stand with the torrents. */
const KIND_OF = {
  torrent: "torrents",
  usenet: "usenet",
  online: "online",
  unsure: "unsure",
} as const;

const TITLE: Record<HandGroup["id"] | "local", string> = {
  local: "Local library",
  sub: "Sub",
  dub: "Dub",
  dual: "Sub and Dub",
  unknown: "Voices not stated",
  torrents: "Torrent streaming",
  online: "Online streaming",
  other: "Other",
  foreign: "Other languages",
};
const MEANS: Partial<Record<HandGroup["id"] | "local", string>> = {
  sub: "Original voices, with subtitles",
  dub: "Spoken in another language",
  dual: "Both voices in one file",
};

/** Everything that was found, in words: who has it, what is heard, how good and how large it is. */
export function HandList({
  streams,
  isAnime,
  audioFirst,
  wish = null,
  lastPlayed,
  failed,
  matchFor,
  onPlay,
  onIntent,
  onIntentCancel,
}: {
  streams: ScoredStream[];
  isAnime: boolean;
  audioFirst: Voice | null;
  /** Sets what is in other languages apart. */
  wish?: Wish | null;
  lastPlayed: ScoredStream | null;
  failed: Set<ScoredStream>;
  matchFor?: (s: ScoredStream) => "same" | "close" | null;
  onPlay: (s: ScoredStream) => void;
  onIntent?: (s: ScoredStream) => void;
  onIntentCancel?: (s: ScoredStream) => void;
}) {
  const t = useT();
  const [names, setNames] = useState(false);
  /** What was shown whole, by its sources: groups change while more is still being found. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const now = useNowPlaying();
  const mark = now ? streamMark(now) : null;
  const playing = mark && streams.find((s) => streamMark(s) === mark);
  const groups = useMemo(
    () => handGroups(streams, isAnime, audioFirst, wish),
    [streams, isAnime, audioFirst, wish],
  );
  const serverOf = useMemo(() => serversIn(streams), [streams]);
  const showAll = ({ id, streams: of }: HandGroup) => {
    setWhole((old) => new Set([...old, ...of.map(streamMark)]));
    // The button goes away, so the focus goes on to the first row that came.
    requestAnimationFrame(() =>
      box.current
        ?.querySelectorAll<HTMLElement>(`[data-hand-group="${id}"] [data-hand-play]`)
        [FIRST_OF_GROUP]?.focus({ preventScroll: true }),
    );
  };
  if (streams.length === 0) return null;
  return (
    <div ref={box} className="@container/hand mt-3 flex flex-col gap-9">
      {groups.map((group, at) => {
        const cut =
          group.streams.length > FIRST_OF_GROUP + 2 &&
          !group.streams.some((s) => whole.has(streamMark(s)));
        const seen = new Map<string, number>();
        const lines = group.streams.flatMap((s, i) => {
          const same = streamMark(s);
          seen.set(same, (seen.get(same) ?? 0) + 1);
          return cut && i >= FIRST_OF_GROUP && s !== playing
            ? []
            : [{ s, key: `${same}|${seen.get(same)}` }];
        });
        return (
          <section key={group.id} data-hand-group={group.id} aria-label={t(TITLE[group.id])}>
            <GroupHead
              group={group}
              end={
                at === 0 && (
                  <button
                    type="button"
                    aria-pressed={names}
                    onClick={() => setNames((v) => !v)}
                    className="mt-[5px] shrink-0 rounded-sm text-[13.5px] text-ink-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    {names ? t("Hide file names") : t("Show file names")}
                  </button>
                )
              }
            />
            <ul>
              {lines.map(({ s, key }) => (
                <StreamLine
                  key={key}
                  stream={s}
                  server={serverOf(s)}
                  language={group.language ? null : languageOf(s, isAnime)}
                  isAnime={isAnime}
                  names={names}
                  playing={s === playing}
                  playedLast={s === lastPlayed}
                  failed={failed.has(s)}
                  match={matchFor?.(s) ?? null}
                  onPlay={() => onPlay(s)}
                  onIntent={onIntent && (() => onIntent(s))}
                  onIntentCancel={onIntentCancel && (() => onIntentCancel(s))}
                />
              ))}
            </ul>
            {cut && (
              <button
                type="button"
                onClick={() => showAll(group)}
                className="mt-3 rounded-sm py-1 text-[14px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                {t("Show all {n}", { n: group.streams.length })}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

function GroupHead({
  group,
  end,
}: {
  group: { id: HandGroup["id"] | "local"; language: string | null };
  end?: ReactNode;
}) {
  const t = useT();
  const { id, language } = group;
  const Kind = id === "torrents" || id === "online" || id === "local" ? KIND[id].icon : null;
  const means =
    id === "dub" && language
      ? t("Spoken in {language}", { language: t(language) })
      : MEANS[id] && t(MEANS[id]);
  return (
    <header className="mb-1 flex items-start gap-3 pb-1.5 [&>svg]:mt-[3px]">
      {Kind ? (
        <Kind size={21} strokeWidth={2} aria-hidden className="shrink-0 text-ink" />
      ) : (
        (id === "sub" || id === "dub" || id === "dual") && (
          <VoiceIcon kind={id} size={22} className="text-ink" />
        )
      )}
      <h3 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
        <span
          className={
            id === "foreign" || id === "other"
              ? "text-[16px] font-medium text-ink-muted"
              : "text-[19px] font-medium text-ink"
          }
        >
          {t(TITLE[id])}
        </span>
        {means && <span className="text-[14px] font-normal text-ink-muted">{means}</span>}
      </h3>
      {end}
    </header>
  );
}

type LineProps = {
  kind: keyof typeof KIND;
  name: string;
  server?: string | null;
  /** Small words under the name. */
  facts: (string | null | false | undefined)[];
  /** The file and its technical words. */
  file: string;
  names: boolean;
  resolution: string | null;
  size: number | null;
  playing?: boolean;
  failed?: boolean;
  voice?: ReactNode;
  before?: ReactNode;
  onPlay: () => void;
};

/** The whole row plays: its button is stretched over it. */
function Line(p: LineProps) {
  const t = useT();
  const { icon: Icon, name: kindName } = KIND[p.kind];
  // Their heading says already where a person's own files are.
  const facts = [p.kind !== "local" && t(kindName), ...p.facts].filter(Boolean).join(" · ");
  const label = [t("Play"), p.name, p.server, p.resolution, p.size !== null && formatSize(p.size)]
    .filter(Boolean)
    .join(", ");
  return (
    <div
      className={`group/hand relative grid min-h-[58px] grid-cols-[1.375rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 border-b border-edge-soft/60 py-2 transition-colors focus-within:bg-elevated/40 hover:bg-elevated/40 @min-[620px]/hand:grid-cols-[1.375rem_minmax(0,1fr)_5rem_6rem_5.5rem] @min-[620px]/hand:gap-x-4 ${p.playing ? "text-ink" : ""}`}
    >
      <Icon
        size={17}
        strokeWidth={1.9}
        role="img"
        aria-label={t(kindName)}
        className={`justify-self-center ${p.playing ? "text-ink" : "text-ink-subtle"}`}
      />
      <div className="min-w-0">
        <p
          className={`flex min-w-0 flex-wrap items-baseline gap-x-2.5 ${p.failed ? "opacity-60" : ""}`}
        >
          <span dir="auto" className="max-w-full truncate text-[15.5px] font-medium text-ink">
            {p.name}
          </span>
          {p.server && (
            <span className="max-w-full truncate text-[14px] text-ink-muted">{p.server}</span>
          )}
          {p.playing && (
            <span className="flex shrink-0 items-center gap-1.5 self-center text-[13px] font-medium text-ink">
              <AudioLines size={14} strokeWidth={2.2} aria-hidden />
              {t("Playing")}
            </span>
          )}
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2.5 text-[13px] text-ink-muted">
          {p.voice}
          <span>{facts}</span>
        </p>
        {p.names && p.file && (
          <p
            dir="auto"
            className="mt-0.5 text-[12.5px] leading-snug text-ink-subtle [overflow-wrap:anywhere]"
          >
            {p.file}
          </p>
        )}
        {p.failed && <p className="text-[13px] text-danger">{t("Unavailable, try another.")}</p>}
      </div>
      <span className="text-end text-[15px] font-medium tabular-nums text-ink">{p.resolution}</span>
      <span className="hidden text-end text-[14px] tabular-nums text-ink-muted @min-[620px]/hand:block">
        {p.size !== null && formatSize(p.size)}
      </span>
      <div className="flex items-center justify-end">
        {p.before}
        <button
          type="button"
          data-hand-play
          aria-label={label}
          title={p.file || undefined}
          onClick={p.onPlay}
          className="no-press grid h-10 w-10 place-items-center rounded-lg text-ink-muted transition-colors after:absolute after:inset-0 after:rounded-md group-hover/hand:text-ink"
        >
          <Play size={17} fill="currentColor" />
        </button>
      </div>
    </div>
  );
}

function StreamLine({
  stream,
  server,
  language,
  isAnime,
  names,
  playing,
  playedLast,
  failed,
  match,
  onPlay,
  onIntent,
  onIntentCancel,
}: {
  stream: ScoredStream;
  server: string | null;
  language: string | null;
  isAnime: boolean;
  names: boolean;
  playing: boolean;
  playedLast: boolean;
  failed: boolean;
  match: "same" | "close" | null;
  onPlay: () => void;
  onIntent?: () => void;
  onIntentCancel?: () => void;
}) {
  const t = useT();
  const { shown, child } = useShownSource(stream);
  const kind = KIND_OF[originOf(stream)];
  const { languages, several } = spokenIn(stream);
  const spoken = languages
    .slice(0, 3)
    .map((l) => t(l))
    .join(", ");
  const release = (stream.behaviorHints?.filename ?? stream.title?.split("\n")[0] ?? "").replace(
    /\.(mkv|mp4|avi|webm|m4v)$/i,
    "",
  );
  const link = resolveStreamLink(stream);
  const intent = useRowIntent(onIntent, onIntentCancel);
  return (
    <li
      data-source-row
      aria-current={playing || undefined}
      onPointerEnter={intent.soon}
      onPointerLeave={intent.cancel}
      onFocus={intent.soon}
      onBlur={intent.cancel}
    >
      <Line
        kind={kind}
        name={child ? shown.name?.trim() || t("Source") : wordsOf(stream.addonName) || t("Source")}
        server={child ? null : server}
        facts={[
          !child && several
            ? spoken
              ? t("{languages} and others", { languages: spoken })
              : t("Several languages")
            : (language || (!isAnime && spoken)) && (spoken || t(language!)),
          anyStreamCached(stream) && t("Ready at once"),
          playedLast && !playing && t("Played last"),
          match && t(match === "same" ? "Same file" : "Close match"),
        ]}
        file={
          child
            ? ""
            : [
                release,
                stream.source !== "Other" && stream.source,
                ...streamSummaryParts({ ...stream, size: null }),
                stream.edition,
              ]
                .filter(Boolean)
                .join(" · ")
        }
        names={names}
        resolution={knownResolution(stream)}
        size={knownSize(stream)}
        playing={playing}
        failed={failed}
        before={
          link && (
            <span
              className={`relative z-10 opacity-0 transition-opacity group-focus-within/hand:opacity-100 group-hover/hand:opacity-100 [@media(hover:none)]:opacity-100 @min-[620px]/hand:block ${names ? "" : "hidden"}`}
            >
              <CopyLinkButton url={link} size={15} className="h-9 w-9" />
            </span>
          )
        }
        onPlay={onPlay}
      />
    </li>
  );
}

/** The person's own files of it, best first, in the same rows. */
export function HandFiles({
  entries,
  onPlay,
}: {
  entries: LocalEntry[];
  onPlay: (entry: LocalEntry) => void;
}) {
  const t = useT();
  const child = useActiveKid() !== null;
  const now = useNowPlaying();
  if (entries.length === 0) return null;
  return (
    <section data-hand-group="local" aria-label={t(KIND.local.name)} className="@container/hand">
      <GroupHead group={{ id: "local", language: null }} />
      <ul>
        {entries.map((f) => {
          const voice = voicesOf({ name: f.filename })?.kind;
          return (
            <li key={f.id} data-source-row>
              <Line
                kind="local"
                name={localFileName(f)}
                facts={[]}
                voice={voice && <VoiceMark kind={voice} size={14} />}
                file={child ? "" : f.path}
                names={false}
                resolution={f.resolution ?? null}
                size={f.size ?? null}
                playing={
                  !!now && !now.infoHash && (now.resolvedFilename ?? now.name) === f.filename
                }
                onPlay={() => onPlay(f)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
