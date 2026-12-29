import { useEffect, useState } from "react";
import { List, Trash2 } from "lucide-react";
import { Button, MenuItem, Toggle } from "@/components/studio";
import type { LibraryCover } from "@/lib/addons-store/browse-covers";
import { brandOf } from "@/lib/addons-store/brand-pictures";
import { isAnyLanguage } from "@/lib/addons-store/browse";
import { useT, useUiLanguage } from "@/lib/i18n";
import { usePluginReport } from "@/views/plugins/studio/plugin-detail";
import { useArm, useRunner, type PluginItem } from "@/views/plugins/studio/shared";
import { errorText } from "@/views/settings/plugins-panel/copy";
import { AppIcon } from "./app-icon";
import { coversText, familyLabel } from "../studio/words";
import { useAdding } from "./actions";
import { AddonTest, targetOf } from "./addon-test";
import { Dots, ThingCard } from "./card";
import { useCovers } from "./covers";
import { GetButton } from "./get-button";
import { Pic, useBadPictures } from "./pictures";
import { errorOf, languageLine, type Mine, type Thing } from "./things";
import { CopyLink, PageTop, RemoveButton, Row, Rows, Strip, type Removal } from "./window-parts";

/** More names than this say less than "Many languages" does. */
const MAX_LANGUAGES = 12;

function useLanguages(langs: string[]): string {
  const t = useT();
  const ui = useUiLanguage();
  const codes = [...new Set(langs)];
  if (!codes.length || codes.length <= 3 || codes.some(isAnyLanguage))
    return languageLine(t, ui, codes);
  if (codes.length > MAX_LANGUAGES) return t("Many languages");
  return codes.map((code) => languageLine(t, ui, [code])).join(", ");
}

/** Everything about one add-on: what it is, what it may do, and the switches of one you have. */
export function About({
  thing,
  plugin,
  hasList,
  onList,
  alike = [],
  onInfo,
}: {
  thing: Thing;
  /** The plugin behind it, for what only one of those can tell. */
  plugin?: PluginItem;
  hasList: (url: string) => boolean;
  onList: (url: string) => void;
  /** Others for the same thing. */
  alike?: Thing[];
  onInfo?: (key: string) => void;
}) {
  const t = useT();
  const { errors } = useAdding();
  const [failed, setFailed] = useState<string | null>(null);
  const { item, mine } = thing;
  const one = { ...item, ...stripped(mine) };
  // Pier's own reading of a site or a library, with nobody else's code in it.
  const free = thing.key.startsWith("free|") || thing.key.startsWith("source|");
  const library = item?.from === "free" ? item.library : null;
  const { covers } = useCovers(library);
  const list = mine?.list ?? (item?.from === "list" ? item.list : undefined);
  const ui = useUiLanguage();
  const languages = useLanguages(one.langs ?? []);
  const short = languageLine(t, ui, one.langs ?? []);
  const error = errorOf(thing, errors);
  const hosts = mine?.hosts ?? [];
  const seen = plugin?.plugin.learnedHosts ?? [];
  const by = one.by ?? (free ? undefined : list?.name);
  const since = plugin?.plugin.installedAt;
  const day = (at: number) => new Date(at).toLocaleDateString(ui, { dateStyle: "long" });
  const problem = error !== undefined ? errorText(t, error) : (failed ?? mine?.note);
  const brand = brandOf(one.name!);
  const removal = useRemoval(mine, setFailed);
  const known = list && hasList(list.url);
  // The button itself says it for one that is on and has nothing better to press.
  const says = !mine || (!mine.update && !mine.open && mainOf(thing) === "get" && mine.on);
  return (
    <div className="ab-panel">
      <PageTop
        name={one.name!}
        logo={one.icon}
        by={by && <bdi>{by}</bdi>}
        state={says ? null : mine!.on ? t("Installed") : t("Turned off")}
        line={one.about}
        main={<Main thing={thing} onProblem={setFailed} />}
        bar={<Main thing={thing} small onProblem={setFailed} />}
        menu={
          (known || mine) && (
            <Dots label={t("More for {name}", { name: one.name! })}>
              {(close) => (
                <>
                  {known && (
                    <MenuItem
                      icon={<List size={15} />}
                      label={t("Show its list")}
                      onSelect={() => {
                        close();
                        onList(list.url);
                      }}
                    />
                  )}
                  {mine && (
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      danger
                      disabled={removal.busy}
                      label={removal.armed ? t("Press again to remove") : t("Remove")}
                      onSelect={() => {
                        if (removal.armed) close();
                        removal.press();
                      }}
                    />
                  )}
                </>
              )}
            </Dots>
          )
        }
        links={list && <CopyLink text={list.url} label={t("Copy the link of its list")} />}
        problem={problem}
        facts={[
          [t("For"), coversText(t, one.covers!)],
          [t(short.includes(",") ? "Languages" : "Language"), short],
          [
            t("Version"),
            one.version && (mine?.newVersion ? `${one.version} → ${mine.newVersion}` : one.version),
          ],
          [t("Made for"), familyLabel(one.family!)],
        ]}
      />
      {covers.length > 0 && <SomeBooks covers={covers} key={library} />}
      {mine && (mine.setOn || mine.settings) && (
        <Rows title={t("Settings")}>
          {mine.setOn && <OnSwitch mine={mine} onProblem={setFailed} />}
          {mine.settings && (
            <Row
              name={t("Options")}
              action={
                <Button size="sm" onClick={mine.settings}>
                  {t("Settings")}
                </Button>
              }
            />
          )}
        </Rows>
      )}
      {!free && (
        <Rows title={t("Details")}>
          {languages !== short && <Row name={t("Languages")}>{languages}</Row>}
          <Row name={t("What it can do")}>
            {hosts.length > 0 && hosts.length <= 4
              ? t("It can reach {hosts}.", { hosts: hosts.join(", ") })
              : t("It can reach any public website.")}
            {seen.length > 0 && (
              <small>{t("Seen so far: {hosts}", { hosts: seen.join(", ") })}</small>
            )}
            <small>
              {one.family === "android"
                ? t("It can't see your Pier account.")
                : t("It can't see your files or your accounts.")}
            </small>
          </Row>
          {list && (
            <Row name={t("Comes from")}>
              {known ? (
                <button type="button" className="ab-link" onClick={() => onList(list.url)}>
                  {list.name}
                </button>
              ) : (
                list.name
              )}
            </Row>
          )}
          <Row name={t("Made for")}>
            <span className="ab-named-app">
              <AppIcon family={one.family!} />
              {familyLabel(one.family!)}
            </span>
          </Row>
          {since ? <Row name={t("Installed")}>{day(since)}</Row> : null}
          {mine && <AddonTest target={targetOf(mine)} on={mine.on} />}
          {plugin && <Report item={plugin} />}
        </Rows>
      )}
      {free && mine && (
        <Rows title={t("Details")}>
          <AddonTest target={targetOf(mine)} on={mine.on} />
        </Rows>
      )}
      {alike.length > 0 && onInfo && (
        <section className="ab-rows">
          <h3>{t("More like this")}</h3>
          <ul className="ab-alike">
            {alike.map((other) => (
              <ThingCard key={other.key} thing={other} open={false} onInfo={onInfo} />
            ))}
          </ul>
        </section>
      )}
      {!free && (
        <p className="ab-foot">
          {t("Pier did not make it and has not checked it.")}
          {brand && ` ${t("{site} has nothing to do with this add-on.", { site: brand.name })}`}
        </p>
      )}
      {mine && <RemoveButton name={mine.name} removal={removal} />}
    </div>
  );
}

/** One that is off, or that waits for a key, has something better to press than "Installed". */
function mainOf({ mine }: Thing): "on" | "setup" | "get" {
  if (mine && !mine.on && mine.setOn && !mine.locked) return "on";
  return mine?.on && mine.note && mine.settings && !mine.update ? "setup" : "get";
}

/** The one thing to press: large under the picture, small in the bar once that is out of sight. */
function Main({
  thing,
  small = false,
  onProblem,
}: {
  thing: Thing;
  small?: boolean;
  onProblem: (text: string | null) => void;
}) {
  const t = useT();
  const { busy, errors, run } = useRunner();
  const problem = errors.on;
  useEffect(() => {
    if (problem) onProblem(problem);
  }, [problem, onProblem]);
  const size = small ? "sm" : "lg";
  const kind = mainOf(thing);
  if (kind === "get") return <GetButton thing={thing} big page />;
  if (kind === "setup")
    return (
      <Button variant="primary" size={size} onClick={thing.mine!.settings}>
        {t("Set up")}
      </Button>
    );
  return (
    <Button
      variant="primary"
      size={size}
      loading={busy === "on"}
      onClick={() => void run("on", async () => thing.mine!.setOn!(true))}
    >
      {t("Turn on")}
    </Button>
  );
}

function OnSwitch({ mine, onProblem }: { mine: Mine; onProblem: (text: string | null) => void }) {
  const t = useT();
  const { busy, errors, run } = useRunner();
  const problem = errors.on;
  useEffect(() => {
    if (problem) onProblem(problem);
  }, [problem, onProblem]);
  return (
    <Row
      name={t("On")}
      action={
        <Toggle
          checked={mine.on}
          disabled={mine.locked || busy !== null}
          label={t(mine.on ? "Turn {name} off" : "Turn {name} on", {
            name: mine.name,
          })}
          onChange={(on) => void run("on", async () => mine.setOn!(on))}
        />
      }
    />
  );
}

/** Removing takes two presses, wherever they are made. */
function useRemoval(mine: Mine | undefined, onProblem: (text: string | null) => void): Removal {
  const { armed, arm } = useArm();
  const { busy, errors, run } = useRunner();
  const problem = errors.remove;
  useEffect(() => {
    if (problem) onProblem(problem);
  }, [problem, onProblem]);
  return {
    armed: armed === "remove",
    busy: busy !== null,
    press: () => {
      if (mine) arm("remove", () => void run("remove", mine.remove));
    },
  };
}

/** What a plugin did last, and the way back from an update that broke it. */
function Report({ item }: { item: PluginItem }) {
  const t = useT();
  const { plugin, adapter } = item;
  const { busy, errors, run, activity, log } = usePluginReport(item);
  const problem = errors.revert;
  return (
    <>
      {plugin.canRevert && plugin.previousVersion && adapter.revert && (
        <Row
          name={t("Version")}
          action={
            <Button
              size="sm"
              loading={busy === "revert"}
              onClick={() => void run("revert", () => adapter.revert!(plugin.id))}
            >
              {t("Revert to v{version}", { version: plugin.previousVersion })}
            </Button>
          }
        >
          {`v${plugin.version}`}
          {problem && <small data-bad="">{problem}</small>}
        </Row>
      )}
      {adapter.log && adapter.kind === "stream" && (
        <Row name={t("Recent activity")}>
          {activity}
          {log.length > 0 && (
            <pre dir="ltr" tabIndex={0}>
              {log
                .map((l) => `${new Date(l.at).toLocaleTimeString()} ${l.level} ${l.text}`)
                .join("\n")}
            </pre>
          )}
        </Row>
      )}
    </>
  );
}

/** Covers of what is really in it. When none of them loads there is nothing to look at. */
function SomeBooks({ covers }: { covers: LibraryCover[] }) {
  const t = useT();
  const [bad, markBad] = useBadPictures();
  const good = covers.filter((one) => !bad.has(one.cover));
  if (!good.length) return null;
  return (
    <Strip title={t("Some of its books")} className="ab-books">
      {good.map((one) => (
        <li key={one.cover} title={one.title}>
          <Pic src={one.cover} width={400} onBad={() => markBad(one.cover)} />
        </li>
      ))}
    </Strip>
  );
}

/** The parts of what the person has that say more than the list does. */
function stripped(mine: Mine | undefined): Partial<Mine> {
  if (!mine) return {};
  return Object.fromEntries(
    Object.entries(mine).filter(
      ([, value]) =>
        value !== undefined && value !== null && !(Array.isArray(value) && !value.length),
    ),
  ) as Partial<Mine>;
}
