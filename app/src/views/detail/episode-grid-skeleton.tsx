import { useT } from "@/lib/i18n";
import { useFullTitle } from "./studio/full-title";

/** The place of the episodes while they load: seen only when that takes longer than a moment. */
export function EpisodeGridSkeleton({
  count = 10,
  layout,
}: {
  count?: number;
  layout?: "strip" | "grid" | "list";
}) {
  const full = useFullTitle();
  const list = layout === "list";
  return (
    <div
      aria-hidden
      data-episodes-wait=""
      className={
        list
          ? "calm-wait flex flex-col gap-1"
          : full && layout !== "grid"
            ? "calm-wait flex gap-4 overflow-hidden [&>*]:w-[var(--title-card-w)] [&>*]:shrink-0"
            : "calm-wait grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(200px,1fr))]"
      }
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={list ? "flex items-center gap-5 p-3" : "flex flex-col gap-2.5"}>
          <div
            className={`aspect-video rounded-[8px] bg-elevated ${list ? "w-[200px] shrink-0" : ""}`}
          />
          <div className={list ? "flex flex-1 flex-col gap-2.5" : "flex flex-col gap-2.5 py-1"}>
            <div className="h-3.5 w-3/5 max-w-72 rounded bg-elevated" />
            <div className="h-3 w-1/4 max-w-28 rounded bg-elevated/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The same for the narrow list beside a video. */
export function EpisodeSideWait({ count, columns = false }: { count: number; columns?: boolean }) {
  return (
    <div
      aria-hidden
      data-episodes-wait=""
      className={`calm-wait min-h-0 overflow-y-clip ${columns ? "grid max-h-[34rem] content-start gap-x-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" : "flex flex-col"}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex h-[72px] shrink-0 items-center gap-3 px-2">
          <div className="aspect-video w-[100px] shrink-0 rounded-md bg-elevated" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-3 w-3/5 rounded bg-elevated" />
            <div className="h-2.5 w-1/4 rounded bg-elevated/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The episodes did not come: said once, with the way to ask again. */
export function EpisodesFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <p
      role="status"
      data-episodes-failed=""
      className="flex min-h-24 items-center gap-4 text-[15px] text-ink-muted"
    >
      {t("Episode information is unavailable")}
      <button
        type="button"
        onClick={onRetry}
        className="rounded-sm font-medium text-ink underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        {t("Try again")}
      </button>
    </p>
  );
}
