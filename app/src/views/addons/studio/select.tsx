import { useCallback, useContext, useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { Button, Dialog } from "@/components/studio";
import { Spinner } from "@/views/plugins/studio/shared";
import {
  PlainError,
  removeInTurn,
  stopRemoving,
  useIsGoing,
  useIsRemoving,
  useRemoving,
} from "@/lib/addons-store/bulk-remove";
import { stopTest } from "@/lib/addons-store/tester/store";
import { whoIsHere } from "@/lib/child-open";
import { useT } from "@/lib/i18n";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import { errorText } from "@/views/settings/plugins-panel/copy";
import { InFront } from "../browse/living";
import { choose, chooseNothing, isWatched, useChosen, type Chosen } from "./chosen";
import type { T } from "./words";

/** How many are named before "and 12 more". */
const NAMED = 5;

/** Something that can be ticked and deleted. */
export type Choice = {
  key: string;
  name: string;
  /** Said beside the name when another one has the same name. */
  at?: string;
  /** The keys of the tests to stop before it goes. */
  tests: string[];
  remove: () => Promise<unknown>;
};

/** Which names stand there more than once. */
const doubledNames = (choices: readonly Choice[]): Set<string> => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { name } of choices) (seen.has(name) ? twice : seen).add(name);
  return twice;
};

export type Selecting<C extends Choice> = {
  on: boolean;
  /** Set while they are being deleted. */
  removing: boolean;
  start: () => void;
  leave: () => void;
  has: (key: string) => boolean;
  toggle: (key: string) => void;
  all: () => void;
  /** Exactly what Delete takes off. */
  picked: C[];
  /** How many of those a filter or a search hides. */
  hidden: number;
  everyShown: boolean;
  /** Where one is from, when its name alone doesn't tell. */
  whereOf: (choice: Pick<Choice, "name" | "at">) => string | undefined;
  failed: Chosen["failed"];
  asking: boolean;
  ask: (open: boolean) => void;
  remove: () => Promise<void>;
  button: React.RefObject<HTMLButtonElement | null>;
};

/**
 * Picking several and deleting them together. Ticks stay through a search or a filter. What
 * another device takes off meanwhile is no longer picked.
 */
export function useSelecting<C extends Choice>({
  page,
  choices: read,
  shown,
  after,
  doneText,
  showToast,
}: {
  /** Names the page these are on. */
  page: string;
  /** Everything there is, hidden or not. Only asked for while selecting. */
  choices: () => C[];
  /** The keys on the page now. */
  shown: readonly string[];
  /** Done once behind the last one that went. */
  after?: () => Promise<unknown>;
  doneText: (removed: C[]) => string;
  showToast?: (kind: "ok" | "error", text: string) => void;
}): Selecting<C> {
  const t = useT();
  const active = useContext(InFront);
  const { on, ticks, asking, failed } = useChosen(page);
  const removing = useIsRemoving();
  const button = useRef<HTMLButtonElement>(null);

  const choices = on ? read() : [];
  const picked = choices.filter((one) => ticks.has(one.key));
  const visible = new Set(shown);
  const twice = doubledNames(choices);

  const leave = useCallback(() => chooseNothing(page), [page]);
  // Nothing to take back once it is going; Back then leaves the page as always.
  useBackSteps(active && on && !removing, () => {
    leave();
    return true;
  });
  // The button that was pressed went with the bar.
  const was = useRef(on);
  useEffect(() => {
    if (was.current && !on && document.activeElement === document.body)
      button.current?.focus({ preventScroll: true });
    was.current = on;
  }, [on]);
  // A question about nothing is over. The next tick doesn't ask it again.
  const pointless = asking && !picked.length;
  useEffect(() => {
    if (pointless) choose(page, { asking: false });
  }, [pointless, page]);

  const toggle = (key: string) => {
    if (removing) return;
    const next = new Set(ticks);
    if (!next.delete(key)) next.add(key);
    choose(page, { ticks: next });
  };

  const remove = async () => {
    const going = picked;
    const who = whoIsHere();
    choose(page, { asking: false, failed: new Map() });
    const result = await removeInTurn(
      going.map(({ key, tests, remove }) => ({
        key,
        remove: () => {
          tests.forEach(stopTest);
          return remove();
        },
      })),
      after,
    );
    if (!result) return;
    // Whoever is here now did not ask for it.
    if (whoIsHere() !== who) return leave();
    const removed = new Set(result.removed);
    if (removed.size) showToast?.("ok", doneText(going.filter((one) => removed.has(one.key))));
    if (!result.failed.length && !result.left.length) return leave();
    const names = new Map(going.map((one) => [one.key, one.name]));
    const problems = new Map(
      result.failed.map(({ key, problem }) => [
        key,
        {
          name: names.get(key)!,
          reason: problem instanceof PlainError ? problem.message : errorText(t, problem),
        },
      ]),
    );
    choose(page, {
      on: true,
      ticks: new Set([...problems.keys(), ...result.left]),
      failed: problems,
    });
    // Somebody who went elsewhere hears it there, and finds it here with the reason.
    if (problems.size && !isWatched(page))
      showToast?.(
        "error",
        notDeleted(
          t,
          [...problems.values()].map((one) => one.name),
        ),
      );
  };

  return {
    on,
    removing,
    start: () => choose(page, { on: true }),
    leave,
    has: (key) => ticks.has(key),
    toggle,
    all: () => {
      if (!removing) choose(page, { ticks: new Set([...ticks, ...shown]) });
    },
    picked,
    hidden: picked.filter((one) => !visible.has(one.key)).length,
    everyShown: shown.every((key) => ticks.has(key)),
    whereOf: (choice) => (twice.has(choice.name) ? choice.at : undefined),
    failed,
    asking: asking && !pointless,
    ask: (asking) => choose(page, { asking }),
    remove,
    button,
  };
}

export function SelectButton({ select }: { select: Selecting<Choice> }) {
  const t = useT();
  return (
    <button
      ref={select.button}
      type="button"
      className="ab-quiet"
      aria-pressed={select.on}
      aria-disabled={select.removing || undefined}
      onClick={() => {
        if (select.removing) return;
        if (select.on) select.leave();
        else select.start();
      }}
    >
      {t("Select")}
    </button>
  );
}

/** The tick of a row, or that it is going now. */
export function RowTick({ id, on }: { id: string; on: boolean }) {
  return useIsGoing(id) ? (
    <span className="ab-busy">
      <Spinner size={15} />
    </span>
  ) : (
    <Tick on={on} />
  );
}

/** The whole row or tile is the button; this only shows its state. */
export function Tick({ on }: { on: boolean }) {
  return (
    <span className="ab-tick" data-on={on || undefined} aria-hidden>
      {on && <Check strokeWidth={3} />}
    </span>
  );
}

export function TickHit({
  select,
  id,
  name,
  at,
}: {
  select: Selecting<Choice>;
  id: string;
  name: string;
  at?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      className="ab-hit"
      aria-checked={select.has(id)}
      aria-disabled={select.removing || undefined}
      aria-label={name}
      aria-description={at}
      onClick={() => select.toggle(id)}
    />
  );
}

const inWords = (t: T, names: string[]): string => {
  const said = names.slice(0, NAMED).join(", ");
  const count = names.length - NAMED;
  return count > 0 ? `${said} ${t("and {count} more", { count })}` : said;
};

const notDeleted = (t: T, names: string[]): string =>
  t("Not deleted: {names}.", { names: inWords(t, names) });

/** What is picked and what to do with it, with the question before anything goes. */
export function SelectBar<C extends Choice>({
  select,
  question,
}: {
  select: Selecting<C>;
  question: (picked: C[]) => string;
}) {
  const t = useT();
  const removing = useRemoving();
  const { picked, hidden, failed, whereOf, ask } = select;
  const reasons = new Map<string, string[]>();
  // Also when it isn't on the page just now: its list may not have been read.
  for (const [key, { name, reason }] of failed)
    if (select.has(key)) reasons.set(reason, [...(reasons.get(reason) ?? []), name]);
  if (!select.on) return null;
  return (
    <div className="ab-select-bar" role="group" aria-label={t("Select")}>
      <p role="status">
        <b>
          {removing
            ? t("Deleting {done} of {total}", {
                done: Math.min(removing.done + 1, removing.total),
                total: removing.total,
              })
            : t("{count} selected", { count: picked.length })}
        </b>
        {!removing && hidden > 0 && <span>{t("Not shown: {count}", { count: hidden })}</span>}
      </p>
      {removing ? (
        <button
          type="button"
          className="ab-quiet"
          aria-disabled={removing.stopping || undefined}
          onClick={stopRemoving}
        >
          {t("Stop")}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="ab-quiet"
            aria-disabled={select.everyShown || undefined}
            onClick={select.all}
          >
            {t("Select all")}
          </button>
          <button
            type="button"
            className="ab-quiet ab-select-delete"
            aria-disabled={!picked.length || undefined}
            onClick={() => {
              if (picked.length) ask(true);
            }}
          >
            {t("Delete")}
          </button>
          <button type="button" className="ab-quiet" onClick={select.leave}>
            {t("Cancel")}
          </button>
        </>
      )}
      {!removing && reasons.size > 0 && (
        <div className="ab-select-problem" role="alert">
          {[...reasons].map(([reason, names]) => (
            <p key={reason} dir="auto">
              {notDeleted(t, names)} {reason}
            </p>
          ))}
        </div>
      )}
      {select.asking && (
        <Dialog
          title={question(picked)}
          onClose={() => ask(false)}
          width={460}
          footer={
            <>
              <Button autoFocus onClick={() => ask(false)}>
                {t("Cancel")}
              </Button>
              <Button variant="danger" onClick={() => void select.remove()}>
                {t("Delete")}
              </Button>
            </>
          }
        >
          <ul className="ab-select-names">
            {picked.slice(0, NAMED).map((one) => (
              <li key={one.key}>
                <b dir="auto">{one.name}</b>
                {whereOf(one) && <span dir="ltr">{whereOf(one)}</span>}
              </li>
            ))}
            {picked.length > NAMED && (
              <li>{t("and {count} more", { count: picked.length - NAMED })}</li>
            )}
          </ul>
          {hidden > 0 && (
            <p className="ab-select-hidden">
              {t("Hidden by your search or filter: {count}", { count: hidden })}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
