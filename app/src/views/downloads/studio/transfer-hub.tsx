import { downloadLabel } from "@/lib/player/child-lines";
import { useState, type ReactNode } from "react";
import { CloudDownload, Ellipsis, FolderOpen, Pause, Play, RotateCcw, X } from "lucide-react";
import { Poster, usePosterChain } from "@/components/poster";
import { Badge, Button, EmptyState, IconButton, Select, staggerStyle } from "@/components/studio";
import { useContextMenu } from "@/lib/context-menu";
import {
  downloadCapabilities,
  SHOW_FILE_LABEL,
  type DownloadItem,
} from "@/lib/download/downloads-store";
import { AT_ONCE, setAtOnce, useAtOnce } from "@/lib/download/at-once";
import { useT } from "@/lib/i18n";
import { savesOnServer } from "@/lib/server/saved";
import { useSettings } from "@/lib/settings";
import { useDownloadItemActions } from "../download-actions";
import { fmtBytes, fmtEta, fmtSpeed } from "../downloads-format";
import { useDemoControls } from "./demo-transfers";
import { TransferStatus, transferName, useTransferClient } from "./transfer-row";
import type { PeerCount } from "./use-torrent-peers";

type Lane = "active" | "queued" | "issue" | "done" | "canceled";

function laneOf(d: DownloadItem): Lane {
  if (d.status === "downloading") return d.waiting ? "queued" : "active";
  if (d.status === "paused") return "queued";
  if (d.status === "error" || d.status === "interrupted") return "issue";
  if (d.status === "done") return "done";
  return "canceled";
}

const FINISHED_PREVIEW = 6;

/** Transfers as one page: what is downloading, what waits, what failed and what is finished. */
export function TransferHub({
  items,
  peers,
  onOpen,
  controls,
}: {
  items: DownloadItem[];
  /** Goes beside the limit. */
  controls?: ReactNode;
  peers: Map<string, PeerCount>;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const limit = useAtOnce();
  const [showAllDone, setShowAllDone] = useState(false);
  const [showCanceled, setShowCanceled] = useState(false);

  const lanes: Record<Lane, DownloadItem[]> = {
    active: [],
    queued: [],
    issue: [],
    done: [],
    canceled: [],
  };
  for (const d of items) lanes[laneOf(d)].push(d);
  lanes.active.sort((a, b) => a.startedAt - b.startedAt);
  // What is paused does not start by itself, so it comes after what waits for its turn.
  lanes.queued.sort(
    (a, b) =>
      Number(a.status === "paused") - Number(b.status === "paused") || a.startedAt - b.startedAt,
  );
  for (const lane of ["issue", "done", "canceled"] as const)
    lanes[lane].sort((a, b) => b.startedAt - a.startedAt);

  const totalBps = lanes.active.reduce((sum, d) => sum + d.bytesPerSec, 0);
  const savedBytes = lanes.done.reduce((sum, d) => sum + (d.totalBytes ?? d.receivedBytes), 0);
  const summary = [
    lanes.active.length > 0 && t("{count} downloading", { count: lanes.active.length }),
    fmtSpeed(totalBps),
    lanes.queued.length > 0 && t("{count} up next", { count: lanes.queued.length }),
    savedBytes > 0 && t("{size} saved", { size: fmtBytes(savedBytes) }),
  ]
    .filter(Boolean)
    .join(" · ");
  const done = showAllDone ? lanes.done : lanes.done.slice(0, FINISHED_PREVIEW);

  if (items.length === 0)
    return (
      <EmptyState
        icon={<CloudDownload size={22} aria-hidden />}
        title={t("Nothing downloading")}
        description={t("Search releases to download what your library is missing.")}
      />
    );

  return (
    <div className="flex flex-col gap-9">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <p className="min-w-0 text-[13.5px] tabular-nums text-ink-muted">{summary}</p>
        <div className="flex shrink-0 items-center gap-3">
          {controls}
          {!savesOnServer() && (
            <Select
              label={t("Downloads at once")}
              value={String(limit)}
              width={150}
              options={AT_ONCE.map((n) => ({
                value: String(n),
                label: n === 0 ? t("No limit") : t("{count} at once", { count: n }),
              }))}
              onChange={(next) => setAtOnce(Number(next))}
            />
          )}
        </div>
      </div>

      {lanes.active.length > 0 && (
        <LaneSection title={t("Downloading")} count={lanes.active.length}>
          {lanes.active.map((d, i) => (
            <HubRow
              key={d.id}
              d={d}
              lane="active"
              index={i}
              peers={peers.get(d.id)}
              onOpen={onOpen}
            />
          ))}
        </LaneSection>
      )}

      {lanes.queued.length > 0 && (
        <LaneSection title={t("Up next")} count={lanes.queued.length}>
          {lanes.queued.map((d, i) => (
            <HubRow key={d.id} d={d} lane="queued" index={i} onOpen={onOpen} />
          ))}
        </LaneSection>
      )}

      {lanes.issue.length > 0 && (
        <LaneSection title={t("Needs attention")} count={lanes.issue.length}>
          {lanes.issue.map((d, i) => (
            <HubRow key={d.id} d={d} lane="issue" index={i} onOpen={onOpen} />
          ))}
        </LaneSection>
      )}

      {lanes.done.length > 0 && (
        <LaneSection
          title={t("Finished")}
          count={lanes.done.length}
          action={
            lanes.done.length > FINISHED_PREVIEW ? (
              <Button variant="ghost" size="sm" onClick={() => setShowAllDone((v) => !v)}>
                {showAllDone
                  ? t("Show fewer")
                  : t("Show all {count}", { count: lanes.done.length })}
              </Button>
            ) : null
          }
        >
          {done.map((d, i) => (
            <HubRow key={d.id} d={d} lane="done" index={i} onOpen={onOpen} />
          ))}
        </LaneSection>
      )}

      {lanes.canceled.length > 0 && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showCanceled}
            onClick={() => setShowCanceled((v) => !v)}
          >
            {showCanceled
              ? t("Hide canceled")
              : t("Canceled ({count})", { count: lanes.canceled.length })}
          </Button>
          {showCanceled && (
            <ul className="studio-stagger -mx-3 mt-2 flex flex-col" data-tv-nav-zone="">
              {lanes.canceled.map((d, i) => (
                <HubRow key={d.id} d={d} lane="canceled" index={i} onOpen={onOpen} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function LaneSection({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h2
          data-studio-heading="section"
          className="text-[length:var(--studio-text-section)] font-semibold leading-6 text-ink"
        >
          {title}
        </h2>
        <span className="text-[13px] tabular-nums text-ink-subtle">{count}</span>
        {action && <div className="ms-auto">{action}</div>}
      </div>
      <ul className="studio-stagger -mx-3 flex flex-col" data-tv-nav-zone="">
        {children}
      </ul>
    </section>
  );
}

function HubRow({
  d,
  lane,
  index,
  peers,
  onOpen,
}: {
  d: DownloadItem;
  lane: Lane;
  index: number;
  peers?: PeerCount;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const contextMenu = useContextMenu();
  const demo = useDemoControls();
  const actions = useDownloadItemActions(d.id, d.title);
  const realCaps = downloadCapabilities(d.id);
  const caps = demo ? demo.caps(d) : realCaps;
  const run = demo ? (action: string) => demo.run(d.id, action) : actions.run;
  const pending = demo ? false : actions.pending;
  const client = useTransferClient(d);
  const poster = usePosterChain(
    settings.rpdbKey,
    d.metaId,
    d.poster ?? undefined,
    d.season != null ? "series" : "movie",
  );
  const isEBook = d.kind === "ebook";
  const pct = Math.round(d.ratio * 100);
  const big = lane === "active";
  const showsProgress = lane === "active" || (lane === "queued" && d.receivedBytes > 0);

  const facts =
    lane === "active"
      ? [
          `${pct}%`,
          fmtSpeed(d.bytesPerSec),
          peers ? t("{count} peers", { count: peers.peers }) : null,
          fmtEta(d),
          d.totalBytes != null
            ? t("{done} of {total}", {
                done: fmtBytes(d.receivedBytes) || "0 KB",
                total: fmtBytes(d.totalBytes),
              })
            : fmtBytes(d.receivedBytes),
        ]
      : lane === "queued" && showsProgress
        ? [
            `${pct}%`,
            d.totalBytes != null
              ? t("{done} of {total}", {
                  done: fmtBytes(d.receivedBytes) || "0 KB",
                  total: fmtBytes(d.totalBytes),
                })
              : null,
          ]
        : lane === "done"
          ? [fmtBytes(d.totalBytes ?? d.receivedBytes), downloadLabel(d.streamLabel)]
          : [];

  return (
    <li
      style={staggerStyle(index)}
      tabIndex={0}
      data-tv-nav-cell=""
      role="button"
      aria-label={`${d.title}${d.subtitle ? ` ${d.subtitle}` : ""}`}
      onClick={() => onOpen(d.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(d.id);
        }
      }}
      onContextMenu={(e) => contextMenu.open(e, actions.source)}
      className={`group flex cursor-pointer items-center gap-4 rounded-[var(--studio-radius-lg)] px-3 transition-colors duration-150 hover:bg-[var(--studio-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${
        big ? "py-3" : "py-2"
      }`}
    >
      <div
        className={`shrink-0 overflow-hidden rounded-[var(--studio-radius-sm)] bg-elevated ${
          big ? "h-[72px] w-12" : "h-12 w-[34px]"
        }`}
      >
        <Poster
          src={isEBook ? (d.poster ?? undefined) : poster.src}
          onError={isEBook ? undefined : poster.onError}
          seed={d.metaId}
          ratio="portrait"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13.5px] font-medium text-ink">
            {[d.title, d.subtitle].filter(Boolean).join(" · ")}
          </span>
          <Badge tone="outline" className="hidden sm:inline-flex">
            {client}
          </Badge>
        </div>
        <span className="truncate text-[12px] text-ink-subtle">{transferName(d)}</span>
        {showsProgress && (
          <div
            role="progressbar"
            aria-label={t("Download progress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className={`mt-1 w-full overflow-hidden rounded-full bg-raised ${big ? "h-1.5" : "h-1"}`}
          >
            <div
              className={`h-full rounded-full transition-[width] duration-700 ease-out ${
                lane === "active" ? "bg-ink" : "bg-ink-subtle"
              }`}
              style={{ width: `${Math.max(1, pct)}%` }}
            />
          </div>
        )}
        {lane === "issue" ? (
          <span className="line-clamp-2 text-[12px] text-danger">
            {d.status === "interrupted"
              ? t("Interrupted: re-download to finish")
              : (d.error ?? t("download error"))}
          </span>
        ) : facts.filter(Boolean).length > 0 ? (
          <span className="truncate text-[12px] tabular-nums text-ink-muted">
            {facts.filter(Boolean).join("  ·  ")}
          </span>
        ) : null}
      </div>
      <div className="hidden w-[112px] shrink-0 md:block">
        <TransferStatus d={d} />
      </div>
      <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
        {lane === "done" && !isEBook && caps?.play && (
          <IconButton
            label={t("Play")}
            icon={<Play size={15} aria-hidden />}
            disabled={pending}
            onClick={() => run("play")}
          />
        )}
        {lane === "done" && caps?.reveal && (
          <IconButton
            label={t(SHOW_FILE_LABEL)}
            icon={<FolderOpen size={15} aria-hidden />}
            disabled={pending}
            onClick={() => run("reveal")}
          />
        )}
        {caps?.start && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => run("start")}>
            {t("Start now")}
          </Button>
        )}
        {(caps?.resume || (caps?.pause && !caps.start)) && (
          <IconButton
            label={d.status === "paused" ? t("Resume download") : t("Pause download")}
            icon={
              d.status === "paused" ? (
                <Play size={15} aria-hidden />
              ) : (
                <Pause size={15} aria-hidden />
              )
            }
            disabled={pending}
            onClick={() => run(d.status === "paused" ? "resume" : "pause")}
          />
        )}
        {caps?.retry && (
          <IconButton
            label={t("Retry download")}
            icon={<RotateCcw size={15} aria-hidden />}
            disabled={pending}
            onClick={() => run("retry")}
          />
        )}
        {caps?.cancel && (
          <IconButton
            label={t("Cancel download")}
            icon={<X size={15} aria-hidden />}
            disabled={pending}
            onClick={() => run("cancel")}
          />
        )}
        <IconButton
          label={t("More actions")}
          icon={<Ellipsis size={16} aria-hidden />}
          aria-haspopup="menu"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            contextMenu.openAt({ x: rect.left, y: rect.bottom }, actions.source);
          }}
        />
      </div>
    </li>
  );
}
