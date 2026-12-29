import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { useOffline } from "@/lib/offline-mode";
import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import {
  installedStreamPluginsSync,
  pluginHealth,
  runnableStreamPlugins,
  subscribeStreamPlugins,
} from "@/lib/streams/plugins";
import { healthErrorText, outageText, siteProblemText } from "@/views/settings/plugins-panel/copy";

/** Long enough to cover a slow pick, short enough that yesterday's outage is not reported as now. */
const FRESH_MS = 3 * 60_000;

type Outage = { id: string; name: string; note: string; refused: boolean };

/** The installed ones, not only those that still run: one that failed three times is resting, and
 * without it the list would be empty just when a source keeps failing. */
function read(t: ReturnType<typeof useT>): { outages: Outage[]; others: boolean } {
  const now = Date.now();
  const outages: Outage[] = [];
  const answered = new Set<string>();
  const hideAdult = adultContentHidden();
  for (const plugin of installedStreamPluginsSync()) {
    if (!plugin.enabled || plugin.repoDisabled || plugin.incompatible) continue;
    if (plugin.nsfw && hideAdult) continue;
    const health = pluginHealth(plugin.id);
    if (!health || health.lastAt == null) continue;
    if (now - health.lastAt > FRESH_MS && !plugin.autoPaused) continue;
    answered.add(plugin.id);
    const { lastError, lastSkip } = health;
    const note = lastError ? healthErrorText(t, lastError) : lastSkip && outageText(t, lastSkip);
    if (!note) continue;
    const refused = !lastError && siteProblemText(t, lastSkip ?? "") !== null;
    outages.push({ id: plugin.id, name: plugin.name, note, refused });
  }
  return { outages, others: runnableStreamPlugins().some((p) => !answered.has(p.id)) };
}

function key(list: Outage[]): string {
  return list.map((o) => `${o.id}|${o.note}`).join("\n");
}

/** Sources that answered with a reason rather than with nothing.
 *
 * An empty picker is the same picture whether a service is down or the title genuinely has no
 * sources, and those are opposite situations for the person looking at it. This is the only place
 * the difference is visible without opening settings. */
export function SourceOutages() {
  const t = useT();
  const offline = useOffline();
  const [{ outages, others }, setFound] = useState(() => read(t));
  useEffect(
    () =>
      subscribeStreamPlugins(() =>
        setFound((prev) => {
          const next = read(t);
          return key(prev.outages) === key(next.outages) && prev.others === next.others
            ? prev
            : next;
        }),
      ),
    [t],
  );
  if (offline || !outages.length) return null;
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-edge-soft/70 bg-canvas/70 px-5 py-4">
      <p className="text-[10.5px] font-bold uppercase tracking-[0.36em] text-ink-subtle">
        {t("Sources unavailable")}
      </p>
      <ul className="flex flex-col gap-1.5">
        {outages.map((o) => (
          <li key={o.id} className="text-[13px] leading-snug text-ink-muted">
            <span className="font-semibold text-ink">{o.name}</span>
            <span className="text-ink-subtle/50"> · </span>
            <span>{o.note}</span>
          </li>
        ))}
      </ul>
      {others ? (
        <p className="text-[12px] leading-snug text-ink-subtle">
          {t("Try another extension you have.")}
        </p>
      ) : (
        outages.some((o) => o.refused) && (
          <p className="text-[12px] leading-snug text-ink-subtle">
            {t("The service refused the request, so there was nothing for the plugin to return.")}
          </p>
        )
      )}
    </div>
  );
}
