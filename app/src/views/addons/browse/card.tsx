import { useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { useEscape } from "@/components/modal-shell";
import { Popover } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { errorText } from "@/views/settings/plugins-panel/copy";
import { useAdding } from "./actions";
import type { Picture } from "./art";
import { GetButton } from "./get-button";
import { errorOf, type Thing } from "./things";
import { noteTile } from "./tile-move";
import { TilePicture, useNear, useTileLook } from "./tile-picture";

/** One of Pier's drawings. Its own colour is there first, so nothing flashes before it. */
export function Art({ picture, className }: { picture: Picture; className: string }) {
  return (
    <span className={className} style={{ background: picture.tone }} aria-hidden>
      <img src={picture.src} alt="" draggable={false} decoding="async" />
    </span>
  );
}

/** A tile: the add-on's real picture, its name beside the button, and two lines about it. */
export function Card({
  name,
  background,
  logo,
  about,
  error,
  corner,
  action,
  busy,
  onOpen,
  dataKey,
  open,
}: {
  name: string;
  /** A wide picture of its own, when it names one. */
  background?: string | null;
  logo?: string | null;
  about?: string;
  error?: string;
  /** A small word over the picture. */
  corner?: ReactNode;
  action: ReactNode;
  busy?: boolean;
  onOpen: () => void;
  dataKey?: string;
  open?: boolean;
}) {
  const box = useRef<HTMLLIElement>(null);
  const near = useNear(box);
  const look = useTileLook({ name, background, logo }, near);
  return (
    <li
      ref={box}
      className="ab-card"
      data-addon={dataKey}
      data-open={open || undefined}
      aria-busy={busy || undefined}
    >
      <TilePicture name={name} look={look} near={near} />
      <button
        type="button"
        className="ab-hit"
        aria-label={name}
        onClick={(event) => {
          noteTile(event.currentTarget, event.detail);
          onOpen();
        }}
      />
      {corner && <span className="ab-card-corner">{corner}</span>}
      <b dir="auto">{name}</b>
      {action}
      {error ? (
        <span className="ab-card-line ab-bad" role="alert" title={error}>
          {error}
        </span>
      ) : (
        <span className="ab-card-line" dir="auto">
          {about}
        </span>
      )}
    </li>
  );
}

/** The card of an add-on in a list, or of a library Pier comes with. */
export function ThingCard({
  thing,
  open,
  onInfo,
}: {
  thing: Thing;
  open: boolean;
  onInfo: (key: string) => void;
}) {
  const t = useT();
  const { errors } = useAdding();
  const item = thing.item!;
  const error = errorOf(thing, errors);
  return (
    <Card
      dataKey={thing.key}
      name={item.name}
      logo={thing.mine?.icon ?? item.icon}
      about={item.about}
      error={error === undefined ? undefined : errorText(t, error)}
      open={open}
      onOpen={() => onInfo(thing.key)}
      action={<GetButton thing={thing} />}
    />
  );
}

/** The button of a card for something that isn't added through a list. Looks like all the others. */
export function PlainGet({
  look,
  word,
  name,
  big = false,
  onPress,
}: {
  look: "add" | "update" | "error" | "busy" | "added";
  word: string;
  name: string;
  /** The one on an add-on's own page. */
  big?: boolean;
  onPress?: () => void;
}) {
  const idle = look === "busy" || look === "added";
  return (
    <button
      type="button"
      className={big ? "ab-get ab-get-big" : "ab-get"}
      data-look={look}
      data-page={big || undefined}
      aria-disabled={idle || undefined}
      aria-busy={look === "busy" || undefined}
      aria-label={`${word} ${name}`}
      onClick={() => {
        if (!idle) onPress?.();
      }}
    >
      <span className="ab-get-word">{word}</span>
      <svg className="ab-get-ring" viewBox="0 0 20 20" aria-hidden>
        <circle cx="10" cy="10" r="8" />
        <circle cx="10" cy="10" r="8" />
      </svg>
    </button>
  );
}

/** The room of the cards while they load. */
export const CardGhosts = ({
  count,
  className = "ab-cards",
}: {
  count: number;
  className?: string;
}) => (
  <ul className={className} aria-hidden>
    {Array.from({ length: count }, (_, n) => (
      <li key={n} className="ab-card ab-ghost">
        <i />
      </li>
    ))}
  </ul>
);

/** Three dots with what else can be done. */
export function Dots({
  label,
  children,
  onClosed,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    onClosed?.();
  };
  useEscape(close, open);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="ab-dots"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MoreHorizontal aria-hidden />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={close} width={230}>
        {children(close)}
      </Popover>
    </>
  );
}
