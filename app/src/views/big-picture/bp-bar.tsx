import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Ellipsis, User, type LucideIcon } from "lucide-react";
import { profileInitials, useProfiles } from "@/lib/profiles";
import type { TopBarStyle } from "@/lib/theme";
import { pushBpBack } from "./bp-back";
import { bpMoreParts, type BpMoreGroupId } from "./bp-bar-style";
import { setBpFocus } from "./bp-focus-core";
import { useBpT } from "./bp-i18n";
import { openBpNav, type BpBarMenu, type BpNavKind } from "./bp-studio-nav";
import { openBpWho } from "./bp-who-is-watching-layer";

// Studio's menu across the top in its short styles: icons, apple, words, one and slide
// (bp-bar-style.ts; "full" is bp-studio-bar.tsx). Looks are in bp-bar-css.ts and follow the
// ring's own attribute, so moving along the bar draws nothing again; only Slide keeps the
// item in its middle, which it does by itself. One word opens its rooms as a plain list, and
// More opens in short columns (bpMoreParts); either owns the ring while it is up.

type Place = { id: string; kind: BpNavKind | null; label: string; icon: LucideIcon | null };
type ListView = "rooms" | "more";
type Row = {
  id: string;
  label: string;
  /** A quiet line that says what the page is for. */
  note?: string;
  icon?: LucideIcon;
  on: boolean;
  go: () => void;
};
/** More: short columns under their headings, and a line of rows below them. */
type Panel = { groups: { id: string; label: string; columns: Row[][] }[]; foot: Row[] };

const MORE = "more";
const PROFILE = "profile";
const MORE_GROUPS: Record<BpMoreGroupId, string> = {
  browse: "Browse",
  sources: "Sources",
  connect: "Connect",
};

/** A mouse gives the ring to what it moves onto. Standing still under a list that opens does not count. */
function followMouse(e: MouseEvent<HTMLElement>): void {
  if (!e.movementX && !e.movementY) return;
  const el = e.currentTarget;
  if (el.dataset.bpFocus !== "true") setBpFocus(el, { silent: true });
}

function Face() {
  const { activeProfile } = useProfiles();
  const avatar = activeProfile?.avatar ?? null;
  const name = activeProfile?.name ?? "";
  const [broken, setBroken] = useState<string | null>(null);
  const image = avatar && avatar !== broken ? avatar : null;
  return (
    <span
      aria-hidden
      data-bp-bar-face
      style={{ background: image ? undefined : activeProfile?.color || "var(--color-ink-muted)" }}
    >
      {image ? (
        <img src={image} alt="" draggable={false} onError={() => setBroken(image)} />
      ) : name ? (
        profileInitials(name)
      ) : (
        <User strokeWidth={2} />
      )}
    </span>
  );
}

const Item = memo(function Item({
  place,
  look,
  name,
  on,
  open,
  far,
  onPick,
}: {
  place: Place;
  look: "icon" | "name" | "both";
  name: string;
  on: boolean;
  /** Its list is up. Undefined for an item without one. */
  open?: boolean;
  /** Slide: how many places it stands from the middle. */
  far?: number;
  onPick: (place: Place, el: HTMLElement) => void;
}) {
  const Icon = place.icon;
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-bar-item={look}
      data-bp-bar-id={place.id}
      data-bp-bar-far={far === undefined ? undefined : Math.min(far, 4)}
      data-bp-tab={place.kind ?? undefined}
      data-bp-tab-on={on ? "true" : undefined}
      aria-label={name}
      aria-current={on ? "page" : undefined}
      aria-haspopup={open === undefined ? undefined : "dialog"}
      aria-expanded={open}
      onClick={(e) => onPick(place, e.currentTarget)}
      onMouseMove={followMouse}
    >
      {look !== "name" && (Icon ? <Icon strokeWidth={2} aria-hidden /> : <Face />)}
      {look !== "icon" && <span data-bp-bar-name>{place.label}</span>}
    </button>
  );
});

function ListRow({ row }: { row: Row }) {
  const Icon = row.icon;
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-bar-row={row.id}
      data-bp-bar-on={row.on ? "" : undefined}
      aria-current={row.on ? "page" : undefined}
      onClick={row.go}
      onMouseMove={followMouse}
    >
      {Icon && <Icon strokeWidth={1.9} aria-hidden />}
      <span>
        {row.label}
        {row.note && <small>{row.note}</small>}
      </span>
    </button>
  );
}

function PanelRows({ panel }: { panel: Panel }) {
  return (
    <div data-bp-columns>
      {panel.groups.length > 0 && (
        <div data-bp-bar-groups>
          {panel.groups.map(({ id, label, columns }) => (
            <div key={id} role="group" aria-label={label}>
              <p aria-hidden>{label}</p>
              <div>
                {columns.map((rows) => (
                  <div key={rows[0].id} data-bp-column>
                    {rows.map((row) => (
                      <ListRow key={row.id} row={row} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {panel.foot.length > 0 && (
        <div data-bp-bar-foot>
          {panel.foot.map((row) => (
            <ListRow key={row.id} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The list under an item. Back or a press beside it closes it and gives the ring back to
 * the item; so does a choice, and the page that opens then takes the ring from there.
 */
function BarList({
  label,
  rows,
  panel,
  seed,
  opener,
  onClose,
}: {
  label: string;
  rows: Row[];
  /** Drawn instead of the rows. */
  panel: Panel | null;
  seed: string;
  opener: HTMLElement;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const list = listRef.current;
    const box = list?.offsetParent?.getBoundingClientRect();
    if (!list || !box) return;
    const from = opener.getBoundingClientRect();
    const edge = box.height * 0.037;
    const width = list.offsetWidth;
    const rtl = getComputedStyle(list).direction === "rtl";
    // Under the middle of its item; One word's list lines its names up with the title.
    const lead = box.height * 0.0222;
    const left =
      opener.dataset.bpBarItem === "title"
        ? rtl
          ? from.right + lead - width
          : from.left - lead
        : from.left + from.width / 2 - width / 2;
    const top = from.bottom - box.top + box.height * 0.011;
    list.style.left = `${Math.max(edge, Math.min(left - box.left, box.width - width - edge))}px`;
    list.style.top = `${top}px`;
    list.style.maxHeight = `${box.height - top - edge}px`;
    const start =
      list.querySelector<HTMLElement>(`[data-bp-bar-row="${seed}"]`) ??
      list.querySelector<HTMLElement>("[data-bp-bar-row]");
    setBpFocus(start, { silent: true });
    return () => {
      if (opener.isConnected) setBpFocus(opener, { silent: true });
    };
  }, [opener, seed]);

  useEffect(
    () =>
      pushBpBack(() => {
        closeRef.current();
        return true;
      }),
    [],
  );

  const root = opener.closest("[data-bp-root]");
  if (!root) return null;
  return createPortal(
    <div data-bp-bar-layer onClick={() => closeRef.current()}>
      <div
        ref={listRef}
        role="dialog"
        aria-label={label}
        data-bp-dialog
        data-bp-scroll-y
        data-bp-bar-list={panel ? "columns" : ""}
        onClick={(e) => e.stopPropagation()}
      >
        {panel ? (
          <PanelRows panel={panel} />
        ) : (
          rows.map((row) => <ListRow key={row.id} row={row} />)
        )}
      </div>
    </div>,
    root,
  );
}

export function BpBar({
  look,
  menu,
  active,
  covered,
  page,
}: {
  look: Exclude<TopBarStyle, "full">;
  menu: BpBarMenu;
  /** The menu page that is open, which may be one under More. */
  active: BpNavKind;
  /** Another layer is up, so a list of the bar's must not stay in front of it. */
  covered: boolean;
  /** Changes with the page, which closes the list. */
  page: string;
}) {
  const t = useBpT();
  const { activeProfile } = useProfiles();
  const [list, setList] = useState<{ view: ListView; seed: string; opener: HTMLElement } | null>(
    null,
  );
  const inBar = active === "search" || menu.rooms.some((entry) => entry.kind === active);
  const current: string = inBar ? active : MORE;
  const who = activeProfile?.name
    ? `${t("Switch profile")}: ${activeProfile.name}`
    : t("Switch profile");

  useEffect(() => setList(null), [page, covered, look]);

  // A page that scrolls under the bar must not be read through it. The mark changes when
  // the top is left or reached again, not on every step, and is set without a render.
  const headRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const head = headRef.current;
    const root = head?.closest("[data-bp-root]");
    if (!head || !root) return;
    const scrolls = new WeakMap<Element, boolean>();
    const under = (box: Element): boolean => {
      const known = scrolls.get(box);
      if (known !== undefined) return known;
      const passes =
        box.closest("main") !== null &&
        box.scrollHeight > box.clientHeight + 1 &&
        box.getBoundingClientRect().top < head.getBoundingClientRect().bottom;
      scrolls.set(box, passes);
      return passes;
    };
    const onScroll = (e: Event) => {
      const box = e.target;
      if (box instanceof Element && under(box)) {
        head.toggleAttribute("data-bp-bar-solid", box.scrollTop > 4);
      }
    };
    // A page that comes back where it was left does not scroll to say so.
    const frame = requestAnimationFrame(() => {
      const boxes = [...root.querySelectorAll("main [data-bp-scroll-y]")];
      head.toggleAttribute(
        "data-bp-bar-solid",
        boxes.some((box) => box.scrollTop > 4 && box.clientHeight > 0 && under(box)),
      );
    });
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [page]);

  const places = useMemo<Place[]>(() => {
    const rooms: Place[] = menu.rooms.map((e) => ({ ...e, id: e.kind, label: t(e.label) }));
    const search: Place[] = menu.search
      ? [{ ...menu.search, id: menu.search.kind, label: t(menu.search.label) }]
      : [];
    const more: Place[] =
      menu.more.length > 0 ? [{ id: MORE, kind: "more", label: t("More"), icon: Ellipsis }] : [];
    const profile: Place = { id: PROFILE, kind: null, label: t("Profile"), icon: null };
    // Words has its names at the start and the two pictures at the end.
    return look === "words"
      ? [...rooms, ...more, ...search, profile]
      : [...search, ...rooms, ...more, profile];
  }, [menu, look, t]);

  const pick = useCallback((place: Place, el: HTMLElement) => {
    if (place.id === MORE) setList({ view: "more", seed: "", opener: el });
    else if (place.kind) openBpNav(place.kind);
    else openBpWho();
  }, []);

  const close = useCallback(() => {
    // More was opened from One word's own list, so Back goes there first.
    setList((now) =>
      now?.view === "more" && now.opener.dataset.bpBarItem === "title"
        ? { view: "rooms", seed: MORE, opener: now.opener }
        : null,
    );
  }, []);

  const go = (kind: BpNavKind) => () => {
    setList(null);
    openBpNav(kind);
  };
  let rows: Row[] = [];
  let panel: Panel | null = null;
  if (list?.view === "more") {
    // Add-ons and Extensions sound alike, so each says what it finds when both are there.
    const both = ["more-addons", "more-extensions"].every((kind) =>
      menu.more.some((entry) => entry.kind === kind),
    );
    const notes: Partial<Record<BpNavKind, string>> = both
      ? {
          "more-addons": t("Movies and shows"),
          "more-extensions": [t("Streams"), t("Manga"), t("Books")].join(" · "),
        }
      : {};
    const listed = (kinds: BpNavKind[]): Row[] =>
      kinds.flatMap((kind) => {
        const entry = menu.more.find((one) => one.kind === kind);
        if (!entry) return [];
        return {
          id: kind,
          label: t(entry.label),
          note: notes[kind],
          icon: entry.icon,
          on: kind === active,
          go: go(kind),
        };
      });
    const parts = bpMoreParts(menu.more.map((entry) => entry.kind));
    panel = {
      groups: parts.groups.map(({ id, columns }) => ({
        id,
        label: t(MORE_GROUPS[id]),
        columns: columns.map(listed),
      })),
      foot: listed(parts.foot),
    };
  } else if (list) {
    rows = places.map((place) => ({
      id: place.id,
      label: place.label,
      on: place.id === current,
      go:
        place.id === MORE
          ? () => setList({ ...list, view: "more", seed: active })
          : place.kind
            ? go(place.kind)
            : () => {
                setList(null);
                openBpWho();
              },
    }));
  }

  const item = (place: Place, far?: number) => (
    <Item
      key={place.id}
      place={place}
      look={
        look === "icons"
          ? "both"
          : look === "slide" || (place.kind !== null && place.kind !== "search")
            ? "name"
            : "icon"
      }
      name={place.id === PROFILE ? who : place.label}
      on={place.id === current}
      open={place.id === MORE ? list?.view === "more" : undefined}
      far={far}
      onPick={pick}
    />
  );

  let body: ReactNode;
  if (look === "one") {
    const here = [...menu.rooms, ...menu.more, ...(menu.search ? [menu.search] : [])].find(
      (entry) => entry.kind === active,
    );
    const title = t(here?.label ?? "Home");
    body = (
      <button
        type="button"
        data-bp-focusable
        data-bp-bar-item="title"
        data-bp-tab={active}
        data-bp-tab-on="true"
        aria-label={`${title}, ${t("Menu")}`}
        aria-current="page"
        aria-haspopup="dialog"
        aria-expanded={list !== null}
        onClick={(e) => setList({ view: "rooms", seed: current, opener: e.currentTarget })}
        onMouseMove={followMouse}
      >
        <span>{title}</span>
        <ChevronDown strokeWidth={2.4} aria-hidden />
      </button>
    );
  } else if (look === "slide") {
    body = <Strip places={places} current={current} hold={list ? MORE : null} item={item} />;
  } else if (look === "words") {
    const tail = places.filter((p) => p.kind === null || p.kind === "search");
    body = (
      <>
        <div data-bp-bar-group>{places.filter((p) => !tail.includes(p)).map((p) => item(p))}</div>
        <div data-bp-bar-group="end">{tail.map((p) => item(p))}</div>
      </>
    );
  } else {
    body = <div data-bp-bar-group>{places.map((p) => item(p))}</div>;
  }

  return (
    <header data-bp-top-bar data-bp-bar={look} ref={headRef}>
      <nav data-bp-row aria-label={t("Menu")}>
        {body}
      </nav>
      {list && (
        <BarList
          key={list.view}
          label={list.view === "more" ? t("More") : t("Menu")}
          rows={rows}
          panel={panel}
          seed={list.seed || active}
          opener={list.opener}
          onClose={close}
        />
      )}
    </header>
  );
}

/** Slide: the names pass under the middle of the screen, the current or focused one stands in it. */
function Strip({
  places,
  current,
  hold,
  item,
}: {
  places: Place[];
  current: string;
  /** The item whose list is up stays in the middle while the ring is in the list. */
  hold: string | null;
  item: (place: Place, far?: number) => ReactNode;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [ring, setRing] = useState<string | null>(null);
  const held = hold ?? ring;
  const middle = Math.max(
    0,
    places.findIndex((p) => p.id === (held ?? current)),
  );

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const centre = () => {
      const el = strip.children[middle];
      if (!(el instanceof HTMLElement)) return;
      strip.style.transform = `translateX(${-(el.offsetLeft + el.offsetWidth / 2)}px)`;
    };
    centre();
    // The names get their real widths only once the font is there.
    const sizes = new ResizeObserver(centre);
    for (const el of strip.children) sizes.observe(el);
    return () => sizes.disconnect();
  }, [middle, places]);

  return (
    <div
      ref={stripRef}
      data-bp-bar-strip={held ? "moving" : "rest"}
      onFocus={(e) =>
        setRing(e.target.closest<HTMLElement>("[data-bp-bar-id]")?.dataset.bpBarId ?? null)
      }
      onBlur={() => setRing(null)}
    >
      {places.map((place, i) => item(place, Math.abs(i - middle)))}
    </div>
  );
}
