import { mainVoice } from "@/lib/voice-choice";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { useDebridClients } from "@/lib/debrid/registry";
import { useLocalLibrary } from "@/lib/local-library";
import { useSettings } from "@/lib/settings";
import {
  movePlaysFrom,
  playsFromOrder,
  PLAYS_FROM_NAME as NAME,
  PLAYS_FROM_NEEDS as NEEDS,
  switchPlaysFrom,
  type PlaysFrom as Kind,
} from "@/lib/source-kinds-setting";
import { torrentReason, type SourceReason } from "@/lib/source-reason";
import { FixButton } from "@/views/detail/anime-source/reason-line";
import { SourceIcon } from "@/views/detail/anime-source/source-line";
import { declaresStream, useAddons } from "@/views/play-picker/use-addons";
import { Section, Segmented, ToggleRow } from "./shared";

/** Why a kind can't give anything here at all, whatever the title. */
function useKindReasons(): (kind: Kind) => SourceReason | null {
  const { settings } = useSettings();
  const { authKey } = useAuth();
  const { addons, unread } = useAddons(authKey, settings);
  const debrids = useDebridClients().length;
  const files = useLocalLibrary();
  const nobody = addons !== null && !unread && !addons.some(declaresStream);
  return (kind) => {
    if (kind === "local")
      return files.length === 0 ? { words: "No files on this device yet.", fix: "folders" } : null;
    const blocked = kind === "torrents" ? torrentReason(settings, debrids) : null;
    if (blocked) return blocked;
    if (!nobody) return null;
    return {
      words:
        kind === "torrents"
          ? "No provider for torrent streaming yet."
          : "No provider for online streaming yet.",
      fix: "providers",
    };
  };
}

/**
 * Where series, films and anime play from: which kinds are offered, in what order they are tried,
 * and what one still needs. The same section stands under Streaming sources and under Anime.
 */
export function SourcesSection({ withSwitch = false }: { withSwitch?: boolean }) {
  const { settings, update } = useSettings();
  const t = useT();
  const shown = settings.animeSourceSwitch;
  if (!shown && !withSwitch) return null;
  return (
    <Section
      title={t("Where titles play from")}
      subtitle={t("When the first one has nothing, the next one is tried.")}
    >
      {withSwitch && (
        <ToggleRow
          label={t("Choose the source on the page")}
          sub={t(
            "Above the episodes, and under the buttons of a film. Off gives anime its old page.",
          )}
          value={shown}
          onChange={(v) => update({ animeSourceSwitch: v })}
        />
      )}
      {shown && <Rows />}
    </Section>
  );
}

function Rows() {
  const t = useT();
  const { settings, update } = useSettings();
  const { order, off } = playsFromOrder(settings);
  const lastOn = order.length - off.length === 1;
  const toggle = (kind: Kind, on: boolean) => {
    const patch = switchPlaysFrom(settings, kind, on);
    if (patch) update(patch);
  };
  const reasonOf = useKindReasons();
  const starts = [
    { value: "all" as const, label: t("All") },
    ...order.filter((k) => !off.includes(k)).map((k) => ({ value: k, label: t(NAME[k]) })),
  ];

  return (
    <>
      {order.map((kind, i) => (
        <div key={kind} className="flex items-center gap-2">
          <span className="-ms-1.5 mt-6 flex shrink-0 self-start">
            <MoveButton
              label={t("Move {name} up", { name: t(NAME[kind]) })}
              disabled={i === 0}
              onClick={() => update(movePlaysFrom(settings, kind, -1))}
            >
              <ChevronUp size={17} aria-hidden />
            </MoveButton>
            <MoveButton
              label={t("Move {name} down", { name: t(NAME[kind]) })}
              disabled={i === order.length - 1}
              onClick={() => update(movePlaysFrom(settings, kind, 1))}
            >
              <ChevronDown size={17} aria-hidden />
            </MoveButton>
          </span>
          <div className="min-w-0 flex-1">
            <ToggleRow
              label={t(NAME[kind])}
              leading={<SourceIcon kind={kind} on={!off.includes(kind)} />}
              sub={t(NEEDS[kind])}
              value={!off.includes(kind)}
              note={lastOn && !off.includes(kind) ? t("One source has to stay on.") : undefined}
              onChange={(v) => toggle(kind, v)}
            />
            {!off.includes(kind) && <Reason reason={reasonOf(kind)} />}
          </div>
        </div>
      ))}
      <Segmented
        label={t("Start with")}
        value={settings.animeSourceStart}
        options={starts}
        onChange={(v) => update({ animeSourceStart: v })}
      />
      <ToggleRow
        label={t("Sub and Dub")}
        sub={t("Next to the source: Sub or Dub for anime, a language for series and films.")}
        value={settings.animeAudioSwitch}
        onChange={(v) => update({ animeAudioSwitch: v })}
      />
      <Segmented
        label={t("I mainly watch")}
        sub={t(
          "For anime. What you choose on a title itself counts for that title, and another source never changes it.",
        )}
        value={mainVoice(settings.animeMainVoice)}
        options={[
          { value: "none", label: t("No preference") },
          { value: "sub", label: t("Sub") },
          { value: "dub", label: t("Dub") },
        ]}
        onChange={(animeMainVoice) => update({ animeMainVoice })}
      />
    </>
  );
}

function Reason({ reason }: { reason: SourceReason | null }) {
  const t = useT();
  if (!reason) return null;
  return (
    <p data-source-reason="" className="-mt-3 pb-4 ps-8 text-[13.5px] text-ink-muted">
      {t(reason.words)}
      {reason.fix && <FixButton fix={reason.fix} className="ms-3" />}
    </p>
  );
}

function MoveButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-8 w-7 place-items-center rounded-md text-ink-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-25"
    >
      {children}
    </button>
  );
}
