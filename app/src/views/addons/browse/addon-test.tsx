import { Fragment, type ReactNode } from "react";
import { Button } from "@/components/studio";
import type {
  TestKind,
  TestReason,
  TestResult,
  TestTarget,
  TestUnit,
  TitleResult,
  Verdict,
} from "@/lib/addons-store/tester/model";
import { startTest, stopTest, useAddonTests } from "@/lib/addons-store/tester/store";
import { usualMs } from "@/lib/addons-store/tester/verdict";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { AddonRow } from "../studio/installed";
import type { T } from "../studio/words";
import { Row } from "./window-parts";

export const targetOf = (row: Pick<AddonRow, "key" | "name" | "covers" | "addon">): TestTarget => ({
  key: row.key,
  name: row.name,
  covers: row.covers,
  addon: row.addon,
});

export function verdictText(t: T, verdict: Verdict): string {
  switch (verdict) {
    case "good":
      return t("Good");
    case "okay":
      return t("Okay");
    case "weak":
      return t("Weak");
    case "none":
      return t("Not working");
    case "key":
      return t("Needs setup");
    case "unsupported":
      return t("Can't be tested");
  }
}

export function reasonText(t: T, why: TestReason): string {
  switch (why) {
    case "offline":
      return t("There was no internet connection. That is not the add-on's fault.");
    case "key":
      return t("It needs a key or an account first. Set it up and test it again.");
    case "blocked":
      return t("Its site refused to answer.");
    case "busy":
      return t("Its site asked for a break. Try again later.");
    case "slow":
      return t("It takes long to answer.");
    case "down":
      return t("It could not be reached.");
    case "changed":
      return t("Pier can't read its answers.");
    case "empty":
      return t("It answered, but had none of these.");
    case "unsupported":
      return t("It has nothing that Pier can look for.");
    case "failed":
      return t("It stopped with an error.");
  }
}

/** The same for one title, where there is room for a word or two. */
function missText(t: T, why: TestReason | undefined): string {
  switch (why) {
    case "blocked":
    case "busy":
      return t("Refused");
    case "slow":
      return t("Took too long");
    case "down":
      return t("Not reached");
    case "changed":
    case "failed":
      return t("Error");
    default:
      return t("Not found");
  }
}

function kindText(t: T, kind: TestKind, found: number, total: number): string {
  const n = { found, total };
  switch (kind) {
    case "anime":
      return t("{found} of {total} anime", n);
    case "films":
      return t("{found} of {total} films", n);
    case "series":
      return t("{found} of {total} series", n);
    case "manga":
      return t("{found} of {total} manga", n);
    case "comics":
      return t("{found} of {total} comics", n);
    case "books":
      return t("{found} of {total} books", n);
    case "live":
      return t("{found} of {total} channels", n);
    case "lists":
      return t("{found} of {total} lists", n);
    case "sites":
      return t("{found} of {total} searches", n);
  }
}

function countText(t: T, unit: TestUnit, count: number): string | null {
  const one = count === 1;
  switch (unit) {
    case "streams":
      return t(one ? "{count} stream" : "{count} streams", { count });
    case "chapters":
      return t(one ? "{count} chapter" : "{count} chapters", { count });
    case "subtitles":
      return t(one ? "{count} subtitle" : "{count} subtitles", { count });
    case "titles":
      return t(one ? "{count} title" : "{count} titles", { count });
    case "results":
      return t(one ? "{count} result" : "{count} results", { count });
    case "details":
      return null;
  }
}

const PICTURES = ["4K", "1440p", "1080p", "720p", "480p"];

function useSeconds(): (ms: number) => string {
  const t = useT();
  const ui = useUiLanguage();
  return (ms) =>
    t("{seconds} s", {
      seconds: Math.max(0.1, ms / 1000).toLocaleString(ui, { maximumFractionDigits: 1 }),
    });
}

/** "9 of 10 anime, 5 of 6 films": what was found, by kind. */
export function foundText(t: T, { titles }: TestResult): string {
  const kinds = [...new Set(titles.map((one) => one.kind))];
  return kinds
    .map((kind) => {
      const those = titles.filter((one) => one.kind === kind);
      return kindText(t, kind, those.filter((one) => one.found).length, those.length);
    })
    .join(", ");
}

/** What a row of the page has room for. */
export function shortText(t: T, result: TestResult): string {
  const { titles, verdict } = result;
  const found = titles.filter((one) => one.found).length;
  const word = verdictText(t, verdict);
  if (!found) return word;
  return `${word} · ${
    new Set(titles.map((one) => one.kind)).size === 1
      ? foundText(t, result)
      : t("found {found} of {total}", { found, total: titles.length })
  }`;
}

/** Facts in a row. Each stands by itself, or a right-to-left line would mix "4K" with the time after it. */
function Facts({ facts, between }: { facts: ReactNode[]; between: string }) {
  return facts.filter(Boolean).map((fact, at) => (
    <Fragment key={at}>
      {at > 0 && between}
      <bdi>{fact}</bdi>
    </Fragment>
  ));
}

/** Looks for well-known titles and says what came back. Only ever on the person's own press. */
export function AddonTest({ target, on }: { target: TestTarget; on: boolean }) {
  const t = useT();
  const { resultOf, runningOf, endOf } = useAddonTests();
  const running = runningOf(target.key);
  const result = resultOf(target.key);
  const end = endOf(target.key);
  const titles = running ? running.done : (result?.titles ?? []);
  return (
    <>
      <Row
        name={t("Check it works")}
        action={
          running ? (
            <Button key="stop" size="sm" onClick={() => stopTest(target.key)}>
              {t("Stop")}
            </Button>
          ) : (
            <Button key="test" size="sm" disabled={!on} onClick={() => void startTest(target)}>
              {t("Test")}
            </Button>
          )
        }
      >
        <div role="status">
          {running ? (
            running.total > 0 ? (
              t("Testing {done} of {total}", {
                done: Math.min(running.done.length + 1, running.total),
                total: running.total,
              })
            ) : (
              t("Testing…")
            )
          ) : (
            <>
              {end === "offline" && <p>{reasonText(t, "offline")}</p>}
              {end === "gone" && <p>{t("It was turned off or removed during the test.")}</p>}
              {result ? (
                <Outcome result={result} />
              ) : on ? (
                !end && t("Looks for well-known titles and counts what it finds.")
              ) : (
                t("Turn it on to test it.")
              )}
            </>
          )}
        </div>
      </Row>
      {titles.length > 0 && <Titles titles={titles} />}
    </>
  );
}

export function Outcome({ result }: { result: TestResult }): ReactNode {
  const t = useT();
  const ui = useUiLanguage();
  const seconds = useSeconds();
  const { titles, verdict, why, catalog, left, stopped, langs } = result;
  const found = titles.filter((one) => one.found);
  const count = found.reduce((sum, one) => sum + one.count, 0);
  const best = PICTURES.find((picture) => found.some((one) => one.best === picture));
  const facts = [
    foundText(t, result),
    found.length > 0 && countText(t, found[0]!.unit, count),
    best && t("best {quality}", { quality: best }),
    langs?.length &&
      t(langs.length === 1 ? "{count} language" : "{count} languages", { count: langs.length }),
    found.length > 0 && t("{time} per title", { time: seconds(usualMs(titles)) }),
  ];
  const when = new Date(result.at).toLocaleString(ui, { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <p className="ab-verdict" data-verdict={verdict}>
        <b>{verdictText(t, verdict)}</b>
        {titles.length > 0 && <span><Facts facts={facts} between=", " /></span>}
      </p>
      {(why || verdict === "unsupported") && (
        <small>{reasonText(t, why ?? "unsupported")}</small>
      )}
      {stopped && left > 0 && (
        <small>
          {stopped === "time"
            ? t("The time was up before the test got to all titles. Not tried: {count}", {
                count: left,
              })
            : t("The test ended there, to leave its site alone. Not tried: {count}", {
                count: left,
              })}
        </small>
      )}
      {catalog && (
        <small>
          {catalog.counted < catalog.lists
            ? t("At least {count} titles, counted on the first pages of {some} of its {lists} lists.", {
                count: catalog.titles.toLocaleString(ui),
                some: catalog.counted,
                lists: catalog.lists,
              })
            : t("At least {count} titles, counted on the first pages of its lists.", {
                count: catalog.titles.toLocaleString(ui),
              })}
        </small>
      )}
      <small>
        {t("Tested {date}. Pier only looked, it played nothing.", { date: when })}
      </small>
    </>
  );
}

function Titles({ titles }: { titles: TitleResult[] }) {
  const t = useT();
  const seconds = useSeconds();
  return (
    <div className="ab-tested">
      <ul aria-label={t("Titles that were tried")}>
        {titles.map((one, at) => (
          <li key={at} data-missed={!one.found || undefined}>
            <bdi title={one.title}>{one.title}</bdi>
            <span>
              {one.found ? (
                <Facts
                  facts={[
                    countText(t, one.unit, one.count) ?? t("Found"),
                    one.best,
                    one.dub && t("Dub"),
                    one.sub && t("Sub"),
                    seconds(one.ms),
                  ]}
                  between=" · "
                />
              ) : (
                missText(t, one.why)
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
