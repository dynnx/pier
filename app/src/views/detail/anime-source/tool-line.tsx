import {
  ChevronDown,
  EyeOff,
  Grid3x3,
  LayoutList,
  PanelBottom,
  PanelRight,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { VoiceMark } from "@/components/icons/voice-icons";
import { MenuItem, MenuSeparator, Popover } from "@/components/studio";
import type { ServerPick, Provider } from "@/lib/anime-source";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import type { Settings } from "@/lib/settings";

const LINK =
  "rounded-sm py-1.5 text-[14px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-40";

export function ToolButton({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button type="button" title={title} onClick={onClick} className={LINK}>
      {children}
    </button>
  );
}

const same = (a: ServerPick | null, b: ServerPick | null) =>
  a?.id === b?.id && a?.server === b?.server;

/** Who to play from: all of them in turn, or one that is installed, or one server of it. */
export function ServerMenu({
  providers,
  pick,
  playing,
  onPick,
}: {
  providers: Provider[];
  pick: ServerPick | null;
  /** The one that plays now. */
  playing: ServerPick | null;
  onPick: (pick: ServerPick | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    return pushBackHandler(() => {
      setOpen(false);
      return true;
    });
  }, [open]);
  const choose = (next: ServerPick | null) => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
    if (!same(next, pick)) onPick(next);
  };
  const nowHint = (p: ServerPick) => (playing && same(playing, p) ? t("Playing") : undefined);
  const gone = pick && !providers.some((p) => p.id === pick.id);
  return (
    <>
      <button
        ref={button}
        type="button"
        data-server-menu
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${LINK} flex max-w-72 items-center gap-1.5`}
      >
        <span className="text-ink-subtle">{t("Server")}</span>
        <span className="truncate text-ink">
          {pick ? [pick.name, pick.server].filter(Boolean).join(" · ") : t("All of them")}
        </span>
        <ChevronDown size={15} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
      </button>
      <Popover anchorRef={button} open={open} onClose={() => setOpen(false)} width={270} fitContent>
        <div className="min-w-[262px] max-h-[min(60vh,28rem)] overflow-y-auto">
          <MenuItem
            label={t("Try all of them")}
            checked={!pick}
            hint={providers.length > 1 ? t("Best first") : undefined}
            wholeHint
            onSelect={() => choose(null)}
          />
          <MenuSeparator />
          {gone && (
            <MenuItem
              label={pick.name}
              checked
              hint={t("Not here")}
              wholeHint
              onSelect={() => choose(pick)}
            />
          )}
          {providers.map((p) => {
            const whole: ServerPick = { id: p.id, name: p.name };
            return (
              <div key={p.id}>
                <MenuItem
                  label={p.name}
                  checked={same(pick, whole)}
                  hint={p.servers.length ? undefined : nowHint(whole)}
                  wholeHint
                  onSelect={() => choose(whole)}
                />
                {p.servers.map((s) => {
                  const one: ServerPick = { ...whole, server: s.name };
                  return (
                    <div key={s.name} className="ps-4">
                      <MenuItem
                        label={s.name}
                        checked={same(pick, one)}
                        wholeHint
                        hint={
                          <span className="flex items-center gap-2.5">
                            {s.voices && <VoiceMark kind={s.voices} size={14} />}
                            {nowHint(one) ?? s.resolution}
                          </span>
                        }
                        onSelect={() => choose(one)}
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

type Look = "pictures" | "numbers";
const LOOK_KEY = "pier.episode-look";
const readLook = (): Look => {
  try {
    return localStorage.getItem(LOOK_KEY) === "numbers" ? "numbers" : "pictures";
  } catch {
    return "pictures";
  }
};
/** How this device shows the episodes of a page: with pictures, or as numbers for a long show. */
export function useEpisodeLook(): [Look, (look: Look) => void] {
  const [look, setLook] = useState(readLook);
  return [
    look,
    (next) => {
      setLook(next);
      try {
        localStorage.setItem(LOOK_KEY, next);
      } catch {
        /* Only not remembered. */
      }
    },
  ];
}

const LOOKS: { id: Look; name: string; icon: LucideIcon }[] = [
  { id: "pictures", name: "Episodes with pictures", icon: LayoutList },
  { id: "numbers", name: "Episode numbers", icon: Grid3x3 },
];

type Place = Settings["animeListPlace"];
/** Where the episodes stand while one plays; anything unknown is the usual. */
export const listPlace = (saved: unknown): Place =>
  saved === "below" || saved === "hidden" ? saved : "beside";

const PLACES: { id: Place; name: string; icon: LucideIcon }[] = [
  { id: "beside", name: "Episodes beside the video", icon: PanelRight },
  { id: "below", name: "Episodes below the video", icon: PanelBottom },
  { id: "hidden", name: "Hide the episodes", icon: EyeOff },
];

export function LookSwitch({ look, onLook }: { look: Look; onLook: (v: Look) => void }) {
  return <Switches label="How episodes look" options={LOOKS} value={look} onChange={onLook} />;
}

export function PlaceSwitch({ place, onPlace }: { place: Place; onPlace: (v: Place) => void }) {
  return <Switches label="Where episodes are" options={PLACES} value={place} onChange={onPlace} />;
}

function Switches<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; name: string; icon: LucideIcon }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const t = useT();
  return (
    <div role="group" aria-label={t(label)} className="flex items-center">
      {options.map(({ id, name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          data-list={id}
          aria-label={t(name)}
          title={t(name)}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`relative grid h-9 w-9 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink ${value === id ? "text-ink" : "text-ink-subtle hover:text-ink"}`}
        >
          <Icon size={18} strokeWidth={value === id ? 2.2 : 1.8} aria-hidden />
          {value === id && (
            <span aria-hidden className="absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-ink" />
          )}
        </button>
      ))}
    </div>
  );
}
