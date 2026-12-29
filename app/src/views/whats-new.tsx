import { useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import * as music from "@/lib/music/navigation";
import { useActiveKid } from "@/lib/profiles";
import { openSublingPage } from "@/lib/subling/pages";
import { useTogether } from "@/lib/together/provider";
import { useView } from "@/lib/view";
import type { WhatsNewEntry } from "@/lib/whats-new/entries";
import { SWITCHES } from "@/lib/whats-new/state";
import { useSeen, WHATS_NEW, writeSeen } from "@/lib/whats-new/seen";
import { useWhatsNewEntries } from "@/lib/whats-new/use-whats-new";
import "./harbor-extras/studio-extras.css";

const PICTURES = import.meta.glob<string>("../assets/whats-new/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const picture = (id: string) => PICTURES[`../assets/whats-new/${id}.webp`];

/** Everything the last big update brought, each with a way to try it. */
export function WhatsNewView({ active }: { active: boolean }) {
  const t = useT();
  const { setView } = useView();
  const kid = !!useActiveKid();
  const entries = useWhatsNewEntries();
  const title = useRef<HTMLHeadingElement>(null);

  const { seen } = useSeen();
  useEffect(() => {
    if (!active) return;
    if (kid) setView("home");
    else if (seen !== WHATS_NEW) writeSeen({ seen: WHATS_NEW });
  }, [active, kid, seen, setView]);

  useEffect(() => {
    if (active) title.current?.focus({ preventScroll: true });
  }, [active]);

  if (kid) return null;
  const big = entries.filter(({ entry }) => entry.big);
  const rest = entries.filter(({ entry }) => !entry.big);
  return (
    <main className="studio-xt-top h-full w-full overflow-y-auto bg-canvas px-5 pb-28 pt-[max(6rem,var(--harbor-floating-back-space,0px))] sm:px-8 lg:px-[var(--page-x,3rem)] lg:pt-[max(7rem,var(--harbor-floating-back-space,0px))]">
      <div className="mx-auto max-w-[1240px]">
        <h1
          ref={title}
          tabIndex={-1}
          className="studio-xt-title font-display text-[40px] font-medium leading-[1.05] tracking-tight text-ink outline-none"
        >
          {t("whatsNew.title")}
        </h1>
        {entries.length === 0 && (
          <p className="mt-3 text-[15px] text-ink-muted">{t("whatsNew.none")}</p>
        )}
        {big.length > 0 && (
          <ul className="mt-7 grid gap-x-7 gap-y-10 md:grid-cols-2">
            {big.map(({ entry, state }) => (
              <Entry key={entry.id} entry={entry} off={state === "off"} />
            ))}
          </ul>
        )}
        {rest.length > 0 && (
          <ul className="mt-12 grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-x-7 gap-y-11">
            {rest.map(({ entry, state }) => (
              <Entry key={entry.id} entry={entry} off={state === "off"} />
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

function Entry({ entry, off }: { entry: WhatsNewEntry; off: boolean }) {
  const t = useT();
  const show = useShow(entry, off);
  const name = t(`whatsNew.${entry.id}`);
  const src = picture(entry.id);
  return (
    <li className="flex min-w-0 flex-col" data-whats-new-entry={entry.id}>
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[14px] bg-elevated after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-ink/10">
        {src && (
          <img
            src={src}
            alt=""
            loading={entry.big ? "eager" : "lazy"}
            draggable={false}
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <h2
        className={`mt-4 font-semibold tracking-[-0.01em] text-ink ${
          entry.big ? "text-[22px] leading-7" : "text-[16px] leading-6"
        }`}
      >
        {name}
      </h2>
      <p
        className={`mt-1 text-ink-muted ${entry.big ? "text-[15px] leading-6" : "text-[14px] leading-[21px]"}`}
      >
        {t(`whatsNew.${entry.id}.line`)}
      </p>
      {off ? (
        <p className="mt-1.5 text-[13px] leading-5 text-ink-subtle">{t("whatsNew.off")}</p>
      ) : (
        entry.where && (
          <p className="mt-1.5 text-[13px] leading-5 text-ink-subtle">
            {t(`whatsNew.${entry.id}.where`, {
              name: typeof entry.where === "string" ? t(entry.where) : "",
            })}
          </p>
        )
      )}
      {show && (
        <div className="mt-auto pt-3.5">
          <button
            type="button"
            onClick={show}
            aria-label={`${off ? t("whatsNew.turnOn") : t("whatsNew.show")}: ${name}`}
            className="flex h-9 w-fit items-center gap-1 rounded-full bg-elevated pe-2.5 ps-4 text-[13.5px] font-medium text-ink transition-colors hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
          >
            {off ? t("whatsNew.turnOn") : t("whatsNew.show")}
            <ChevronRight
              size={16}
              strokeWidth={2}
              className="dir-icon text-ink-muted"
              aria-hidden
            />
          </button>
        </div>
      )}
    </li>
  );
}

/** What "Show me" does, or nothing for what can only be found by hand. */
function useShow(entry: WhatsNewEntry, off: boolean): (() => void) | null {
  const { setView, openSettings } = useView();
  const { openModal } = useTogether();
  if (off) {
    const { section, tab, anchor } = SWITCHES[entry.page as keyof typeof SWITCHES];
    return () => openSettings(section, tab, anchor);
  }
  const go = entry.go;
  if (!go) return null;
  return () => {
    if (go.to === "settings") openSettings(go.section, go.tab, go.anchor);
    else if (go.to === "view") setView(go.view);
    else if (go.to === "together") openModal("auto");
    else if (go.to === "subling") openSublingPage(go.path);
    else {
      const { requestMusicRadio } = music as { requestMusicRadio?: () => void };
      requestMusicRadio?.();
      setView("music");
    }
  };
}
