import { HardDrive, Layers, Magnet, Wifi, type LucideIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { useStuck } from "@/components/studio/sticky-bar";
import { VoiceMark } from "@/components/icons/voice-icons";
import { useT } from "@/lib/i18n";
import { SOURCE_KINDS, type AudioKind, type SourceKind } from "@/lib/anime-source";

const LABEL: Record<SourceKind, string> = {
  all: "All",
  local: "Local library",
  torrents: "Torrent streaming",
  online: "Online streaming",
};
const ICON: Record<SourceKind, LucideIcon> = {
  all: Layers,
  local: HardDrive,
  torrents: Magnet,
  online: Wifi,
};

/** Words in a row, one of them chosen: the arrow keys move the choice. */
export function WordTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  small = false,
  large = false,
}: {
  label: string;
  options: { id: T; text: ReactNode; off?: string }[];
  /** null: none of them is chosen. */
  value: T | null;
  onChange: (id: T) => void;
  small?: boolean;
  large?: boolean;
}) {
  return (
    <div
      role="tablist"
      data-arrow-nav=""
      aria-label={label}
      className={`flex flex-wrap items-center ${small ? "gap-x-4" : large ? "gap-x-7" : "gap-x-6"} gap-y-1`}
    >
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            data-id={o.id}
            aria-selected={on}
            disabled={!!o.off}
            title={o.off}
            tabIndex={on || (!options.some((x) => x.id === value) && o === options[0]) ? 0 : -1}
            onClick={() => onChange(o.id)}
            className={`relative whitespace-nowrap rounded-sm py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-40 ${
              small ? "text-[14px]" : large ? "text-[17px]" : "text-[15px]"
            } ${on ? "text-ink" : "text-ink-subtle hover:text-ink disabled:hover:text-ink-subtle"}`}
          >
            {o.text}
            {on && (
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0.5 h-0.5 rounded-full bg-ink"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Sub | Dub, with the language of the dub. Shown only where there is something to choose. */
export function AudioTabs({
  value,
  onChange,
  dub,
  language,
}: {
  value: AudioKind | null;
  onChange: (a: AudioKind) => void;
  dub: boolean;
  language?: string;
}) {
  const t = useT();
  return (
    <WordTabs<AudioKind>
      small
      label={t("Language")}
      value={value}
      onChange={onChange}
      options={[
        { id: "sub", text: <VoiceMark kind="sub" size={17} /> },
        {
          id: "dub",
          off: dub ? undefined : t("No dub for this episode"),
          text: <VoiceMark kind="dub" size={17} language={dub ? language : undefined} />,
        },
      ]}
    />
  );
}

export { Glyph as SourceIcon };
function Glyph({ kind, on }: { kind: SourceKind; on: boolean }) {
  const Icon = ICON[kind];
  return <Icon size={18} strokeWidth={on ? 2.3 : 1.9} aria-hidden className="shrink-0" />;
}

export function SourceLine({
  kind,
  onKind,
  files,
  kinds = SOURCE_KINDS,
  facts,
}: {
  kind: SourceKind;
  onKind: (k: SourceKind) => void;
  files: number;
  /** Only what is switched on. */
  kinds?: SourceKind[];
  /** A few words about the season, where it has no line of its own. */
  facts?: string;
}) {
  const t = useT();
  const line = useRef<HTMLDivElement>(null);
  useStuck(line);
  return (
    <div
      ref={line}
      data-new="source-line"
      data-source-line
      className="anime-source-line flex flex-wrap items-center justify-between gap-x-8 gap-y-1"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-6">
        {kinds.length > 1 && (
          <WordTabs<SourceKind>
            large
            label={t("Source")}
            value={kind}
            onChange={onKind}
            options={kinds.map((id) => ({
              id,
              text: (
                <span className="flex items-center gap-2">
                  <Glyph kind={id} on={id === kind} />
                  {t(LABEL[id])}
                  {id === "local" && files > 0 && (
                    <span className="text-[13px] font-normal tabular-nums text-ink-subtle">
                      {files}
                    </span>
                  )}
                </span>
              ),
            }))}
          />
        )}
        {facts && <p className="py-2 text-[14px] tabular-nums text-ink-subtle">{facts}</p>}
      </div>
    </div>
  );
}
