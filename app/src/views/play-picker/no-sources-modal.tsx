import type { Meta } from "@/lib/cinemeta";
import { childCant } from "@/lib/debrid/stopped";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { useView } from "@/lib/view";

export function NoSourcesConfiguredModal({ meta }: { meta: Meta }) {
  const { goBack, setView, openSettings } = useView();
  const title = meta.name ?? "this title";
  if (useActiveKid()) return <AskGrownUp onBack={goBack} />;
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6">
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-subtle">
          Pier
        </p>
        <h2 className="mt-3 text-[24px] font-semibold leading-tight text-ink">
          No streaming sources yet
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-muted">
          Pier needs at least one streaming source before it can play {title}. Pick one of the
          options below to get set up.
        </p>
        <ul className="mt-3 space-y-1.5 text-[13.5px] leading-relaxed text-ink-muted">
          <li>· Install a stream addon (Torrentio, Comet, MediaFusion).</li>
          <li>· Add a debrid key (TorBox, Real-Debrid, AllDebrid, Premiumize, Debrid-Link).</li>
        </ul>
        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={() => setView("addons")}
            className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            Browse addons
          </button>
          <button
            onClick={() => openSettings("streaming", "services", "Debrid services")}
            className="flex h-11 items-center justify-center rounded-full bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
          >
            Open settings
          </button>
          <button
            onClick={goBack}
            className="mt-1 text-[12.5px] text-ink-subtle transition-colors hover:text-ink-muted"
          >
            Back
          </button>
        </div>
      </div>
    </main>
  );
}

/** A child gets no way to the add-ons or into Settings from here. */
function AskGrownUp({ onBack }: { onBack: () => void }) {
  const t = useT();
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6">
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <h2 className="text-[24px] font-semibold leading-tight text-ink">
          {t("No streaming sources yet")}
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-muted">
          {t("Ask a grown-up to add a source.")}
        </p>
        <button
          onClick={onBack}
          className="mt-7 flex h-11 w-full items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
        >
          {t("Back")}
        </button>
      </div>
    </main>
  );
}

/** The account has a list, only it could not be read. That is no reason to set anything up. */
export function AddonsUnreadModal({
  onAgain,
  saving = false,
}: {
  onAgain: () => void;
  saving?: boolean;
}) {
  const { goBack } = useView();
  const child = useActiveKid() !== null;
  const t = useT();
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6">
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <h2 className="text-[24px] font-semibold leading-tight text-ink">
          {child ? t(childCant(saving)) : t("Couldn't load your add-ons")}
        </h2>
        {!child && (
          <p className="mt-3 text-[14px] leading-relaxed text-ink-muted">
            {t("Check your connection and try again.")}
          </p>
        )}
        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={onAgain}
            className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {t("Try again")}
          </button>
          <button
            onClick={goBack}
            className="mt-1 text-[12.5px] text-ink-subtle transition-colors hover:text-ink-muted"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
