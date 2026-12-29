const LOW = 20;
const STEP = 12;
const GAP = 6;
const LOOK_MS = 400;
const CONTROL =
  "button,a[href],input,select,textarea,[role=button],[role=switch],[role=slider],[role=tab]";

let note: HTMLElement | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

const low = (el: Element) => el.getBoundingClientRect().height < window.innerHeight / 2;

/**
 * Something to press or drag. The player's time line is a plain box with a hand for a pointer. A whole
 * page that can be clicked is not a button to stay off.
 */
const control = (at: Element) =>
  !!at.closest(CONTROL) || (getComputedStyle(at).cursor === "pointer" && low(at));

/**
 * What the elements were found to be in this look at the page: 2 for a part of something that stays, 1 for
 * another button, 0 for nothing. The same few come back at almost every point.
 */
let known = new Map<Element, number>();
function weight(at: Element): number {
  let is = known.get(at);
  if (is === undefined) known.set(at, (is = stays(at) ? 2 : control(at) ? 1 : 0));
  return is;
}

/** Part of something that stands still over the page: a player's button, another message. */
function stays(at: Element): boolean {
  for (let el: Element | null = at; el; el = el.parentElement)
    if (getComputedStyle(el).position === "fixed")
      return control(at) || low(el);
  return false;
}

/**
 * 2 when a note here would cover a button that stays there; 1 for one that scrolls away. Stops looking once
 * it is as bad as `least`.
 */
function covers(box: DOMRect, middle: number, up: number, least = 2): number {
  const left = middle - box.width / 2;
  const top = window.innerHeight - up - box.height;
  if (left < 0 || top < 0 || left + box.width > window.innerWidth) return 2;
  const across = Math.max(2, Math.ceil(box.width / 16));
  let worst = 0;
  for (let i = 0; i <= across; i += 1)
    for (let y = top - GAP; y <= top + box.height + GAP; y += 4)
      for (const at of document.elementsFromPoint(left + (box.width * i) / across, y)) {
        if (at === note) continue;
        worst = Math.max(worst, weight(at));
        if (worst >= least) return worst;
      }
  return worst;
}

/** The note can stay for long, so it moves above the player's and the page's buttons. */
function place(): void {
  if (!note) return;
  known = new Map();
  const box = note.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const side = Math.min(width / 2, LOW + box.width / 2);
  let best = [box.left + box.width / 2, Number.parseFloat(note.style.bottom)];
  let least = covers(box, best[0], best[1]);
  if (!least) return;
  for (const middle of [width / 2, width - side, side])
    for (let up = LOW; least && up < window.innerHeight * 0.6; up += STEP) {
      const now = covers(box, middle, up, least);
      if (now >= least) continue;
      least = now;
      best = [middle, up];
    }
  note.style.left = `${(best[0] / width) * 100}%`;
  note.style.bottom = `${best[1]}px`;
}

/** A line at the bottom of the page, for what the owner has to know. A click goes through it. */
export function tell(text: string | null): void {
  if (!text) {
    clearInterval(timer);
    note?.remove();
    note = null;
    return;
  }
  if (!note) {
    note = document.createElement("div");
    note.setAttribute("role", "status");
    note.style.cssText = `position:fixed;left:50%;bottom:${LOW}px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;width:max-content;max-width:min(90vw,520px);padding:10px 16px;border-radius:12px;background:#1d1f26;color:#fff;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgb(0 0 0/.4)`;
    document.body.append(note);
    timer = setInterval(place, LOOK_MS);
  }
  note.textContent = text;
  place();
}
