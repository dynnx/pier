import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { addonLogoSrc, resolveAddonLogo } from "@/components/addon-logo";
import { Button, MenuItem, Toggle } from "@/components/studio";
import type { TestTarget } from "@/lib/addons-store/tester/model";
import type { ResolvedAddon } from "@/lib/addons-store/store";
import { useT } from "@/lib/i18n";
import { useArm, useRunner } from "@/views/plugins/studio/shared";
import { AddonDocumentation } from "../addon-documentation";
import { idOf, nameOf } from "../addons-utils";
import { AddonTest } from "../browse/addon-test";
import { AppIcon } from "../browse/app-icon";
import { Card, Dots, PlainGet } from "../browse/card";
import { PageTop, RemoveButton, Row, Rows } from "../browse/window-parts";

/** What the page of a Stremio add-on worked out, and what can be done with it. */
export type StremioAbout = {
  name: string;
  logo?: string | null;
  background?: string;
  kind: string;
  facts: [label: string, value: ReactNode][];
  /** What it asks for before it can do anything. */
  needs?: string;
  text?: string;
  warnings: string[];
  stats: Array<[string, string, boolean?]>;
  slug?: string;
  installed: boolean;
  busy: "install" | "remove" | null;
  /** It can be set up, on a page of its own. */
  configurable: boolean;
  /** It can also be added as it is. */
  plain: boolean;
  /** It answered with an error when it was added. */
  failed: boolean;
  install: () => void;
  remove: () => void;
  configure: () => void;
  copy: (kind: "https" | "stremio") => void;
  rate?: () => void;
  onSite?: () => void;
  address: { shown: boolean; text: string; toggle: () => void };
  extra?: ReactNode;
  /** Others like it, the closest first. */
  alike: ResolvedAddon[];
  installedIds: Set<string>;
  /** What to test, for one that is installed. */
  test?: { target: TestTarget; on: boolean };
  /** Turns one that is installed on and off. */
  setOn?: (on: boolean) => void;
  onOpen: (id: string) => void;
  onInstallAddon: (r: ResolvedAddon) => Promise<unknown>;
};

/** The page of a Stremio add-on: the same parts as every other add-on's. */
export function StremioAboutView(one: StremioAbout) {
  const t = useT();
  const { armed, arm } = useArm();
  const [asked, setAsked] = useState(false);
  const { busy, installed, configurable, setOn } = one;
  const on = one.test?.on ?? true;
  const add = () => {
    setAsked(true);
    one.install();
  };
  const removal = {
    armed: armed === "remove",
    busy: busy !== null,
    press: () => arm("remove", one.remove),
  };
  const here = installed && busy !== "install";
  const main = (small: boolean) => {
    const size = small ? "sm" : "lg";
    if (here && !on && setOn)
      return (
        <Button variant="primary" size={size} onClick={() => setOn(true)}>
          {t("Turn on")}
        </Button>
      );
    if (!installed && !busy && configurable && !one.plain)
      return (
        <Button variant="primary" size={size} onClick={one.configure}>
          {t("Set up")}
        </Button>
      );
    const failed = asked && one.failed;
    return (
      <PlainGet
        big
        look={busy === "install" ? "busy" : here ? "added" : failed ? "error" : "add"}
        word={
          busy === "install"
            ? t("Installing")
            : here
              ? t("Installed")
              : failed
                ? t("Try again")
                : t("Install")
        }
        name={one.name}
        onPress={add}
      />
    );
  };
  return (
    <div className="ab-panel">
      <PageTop
        name={one.name}
        logo={one.logo}
        background={one.background}
        by={one.kind}
        state={here && !on ? t("Turned off") : null}
        line={one.text}
        main={main(false)}
        bar={main(true)}
        menu={
          here && (
            <Dots label={t("More for {name}", { name: one.name })}>
              {(close) => (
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
            </Dots>
          )
        }
        links={
          <>
            <button type="button" onClick={() => one.copy("https")}>
              {t("Copy URL")}
            </button>
            <button type="button" onClick={() => one.copy("stremio")}>
              {t("stremio:// link")}
            </button>
            {one.onSite && (
              <button type="button" onClick={one.onSite}>
                {t("On Stremio-Addons")}
              </button>
            )}
            {one.rate && (
              <button type="button" onClick={one.rate}>
                {t("Rate")}
              </button>
            )}
            {configurable && (installed || one.plain) && (
              <button type="button" onClick={one.configure}>
                {t("Set up on its own page")}
              </button>
            )}
            {one.extra}
          </>
        }
        problem={asked && one.failed && !installed && !busy && t("It could not be added.")}
        facts={one.facts}
      />
      {here && setOn && (
        <Rows title={t("Settings")}>
          <Row
            name={t("On")}
            action={
              <Toggle
                checked={on}
                label={t(on ? "Turn {name} off" : "Turn {name} on", {
                  name: one.name,
                })}
                onChange={setOn}
              />
            }
          />
        </Rows>
      )}
      {one.warnings.length > 0 && (
        <section className="ab-rows">
          <h3>{t("Worth knowing")}</h3>
          <ul className="ab-notes">
            {one.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}
      {one.slug && (
        <div className="ab-docs">
          <AddonDocumentation slug={one.slug} page />
        </div>
      )}
      <Rows title={t("Details")}>
        {one.needs && <Row name={t("Needs")}>{one.needs}</Row>}
        {one.stats.map(([label, value]) => (
          <Row key={label} name={label}>
            {value}
          </Row>
        ))}
        {one.slug && <Row name={t("Comes from")}>stremio-addons.net</Row>}
        <Row name={t("Made for")}>
          <span className="ab-named-app">
            <AppIcon family="stremio" />
            Stremio
          </span>
        </Row>
        {one.test && <AddonTest {...one.test} />}
        <Row
          name={t("Manifest URL")}
          action={
            <Button
              size="sm"
              title={
                one.address.shown
                  ? t("Hide the full URL")
                  : t("URLs can carry debrid keys or tokens; reveal when you need to copy")
              }
              onClick={one.address.toggle}
            >
              {one.address.shown ? t("Hide") : t("Reveal")}
            </Button>
          }
        >
          <span dir="ltr">{one.address.text}</span>
          {!one.address.shown && (
            <small>
              {t(
                "Hidden by default. Manifest paths often carry API keys (debrid tokens, OMDB keys, etc.) you don't want over a shoulder.",
              )}
            </small>
          )}
        </Row>
      </Rows>
      {one.alike.length > 0 && (
        <section className="ab-rows">
          <h3>{t("More like this")}</h3>
          <ul className="ab-alike">
            {one.alike.map((r) => (
              <Other key={r.transportUrl} addon={r} one={one} />
            ))}
          </ul>
        </section>
      )}
      <p className="ab-foot">{t("Pier did not make it and has not checked it.")}</p>
      {here && <RemoveButton name={one.name} removal={removal} />}
    </div>
  );
}

/** Another add-on, on the same small card the pages behind the window use. */
function Other({ addon, one }: { addon: ResolvedAddon; one: StremioAbout }) {
  const t = useT();
  const { busy, errors, run } = useRunner();
  const id = idOf(addon);
  const name = nameOf(addon);
  const failed = !!errors.add;
  return (
    <Card
      name={name}
      background={addon.manifest?.background}
      logo={addonLogoSrc(id, name) ?? resolveAddonLogo(addon.manifest?.logo, addon.transportUrl)}
      about={addon.manifest?.description}
      error={failed ? t("It could not be added.") : undefined}
      busy={busy === "add"}
      onOpen={() => one.onOpen(id)}
      action={
        one.installedIds.has(id) ? (
          <PlainGet look="added" word={t("Added")} name={name} />
        ) : (
          <PlainGet
            look={busy ? "busy" : failed ? "error" : "add"}
            word={failed ? t("Try again") : t("Add")}
            name={name}
            onPress={() => void run("add", () => one.onInstallAddon(addon))}
          />
        )
      }
    />
  );
}
