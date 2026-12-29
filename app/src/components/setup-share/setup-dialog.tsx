import { useMemo, useState } from "react";
import { loadInstalled } from "@/lib/addon-store";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { takeSetup } from "@/lib/setup-share/apply";
import {
  ALL_PARTS,
  SETUP_PARTS,
  type SetupPart,
  type SetupParts,
  type SharedSetup,
} from "@/lib/setup-share/read";
import { getThemeById, type ThemeSettings } from "@/lib/theme";
import { readTiles } from "@/lib/home-tiles";
import { ModalButton, SettingsModal } from "@/views/settings/kit";
import { ROW_DESC } from "@/views/settings/shared";
import { PART_NAMES } from "./part-names";
import { rowTitle } from "./row-title";
import { SetupPicture, shownRows, useMenuOf } from "./setup-picture";

const some = (names: string[], most: number): string =>
  names.slice(0, most).join(", ") + (names.length > most ? ` +${names.length - most}` : "");

/** What somebody shared, first as a picture. Nothing changes before the last button. */
export default function SetupDialog({
  setup,
  onTake,
  onClose,
}: {
  setup: SharedSetup;
  onTake: (parts: SetupParts) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const [parts, setParts] = useState(ALL_PARTS);
  const addons = useMemo(loadInstalled, []);
  const here = SETUP_PARTS.filter((part) => setup[part]);
  const chosen = here.filter((part) => parts[part]);
  const all = useMemo(
    () => takeSetup(settings, setup, ALL_PARTS, addons, 0),
    [settings, setup, addons],
  );
  const { patch, theme } = useMemo(
    () => takeSetup(settings, setup, parts, addons, 0),
    [settings, setup, parts, addons],
  );
  const then = { ...settings, ...patch };

  const whole = { ...settings, ...all.patch };
  const menu = useMenuOf(whole);
  const tiles = whole.homeRows.tilesOn ? readTiles(whole.homeRows.tiles) : [];
  const rows = whole.homeRows.tilesOn
    ? tiles.flatMap((tile) => (tile.kind === "row" ? [tile.source!] : []))
    : shownRows(whole.homeRows);
  const names = rows.map((key) => rowTitle(key, whole.homeRows, addons, t));
  const missing = parts.home && setup.home && names.includes(null);
  const preset = whole.theme.preset as ThemeSettings["preset"];
  const says: Record<SetupPart, string> = {
    theme: all.theme ? t("Its own colors") : (getThemeById(preset)?.name ?? ""),
    home: some(
      names.filter((name) => name !== null),
      4,
    ),
    layout: t("The banner, the size of cards and their titles"),
    menu: some(
      menu.map((page) => page.name),
      5,
    ),
  };

  return (
    <SettingsModal
      open
      onClose={onClose}
      width={1120}
      title={t("This is how your Pier would look")}
      sub={t("Your add-ons, keys, lists and profiles stay as they are.")}
      actions={
        <>
          <ModalButton ghost onClick={onClose}>
            {t("Not now")}
          </ModalButton>
          <ModalButton
            disabled={chosen.length === 0}
            onClick={() => {
              onTake(parts);
              onClose();
            }}
          >
            {t("Use this setup")}
          </ModalButton>
        </>
      }
    >
      <div className="grid gap-7 min-[1000px]:grid-cols-[minmax(0,1fr)_290px]">
        <SetupPicture
          settings={then}
          made={theme}
          className="self-start rounded-lg border border-edge-soft"
        />
        <div className="flex min-w-0 flex-col gap-1">
          {here.map((part) => (
            <Part
              key={part}
              name={t(PART_NAMES[part])}
              says={says[part]}
              on={parts[part]}
              onChange={(on) => setParts((held) => ({ ...held, [part]: on }))}
            />
          ))}
          {(missing || setup.newer) && (
            <p className={`mt-3 ${ROW_DESC}`}>
              {[
                missing &&
                  t("Some rows need add-ons you don't have. They appear once you add them."),
                setup.newer &&
                  t("Made with a newer Pier. What this version doesn't know is left out."),
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
        </div>
      </div>
    </SettingsModal>
  );
}

function Part({
  name,
  says,
  on,
  onChange,
}: {
  name: string;
  says: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex w-full items-start gap-4 rounded-md py-2.5 text-start"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[16px] font-semibold text-ink">{name}</span>
        {says && <span className="text-[14px] leading-[20px] text-ink-muted">{says}</span>}
      </span>
      <span
        aria-hidden
        className={`mt-0.5 flex h-7 w-11 shrink-0 items-center rounded-full p-1 transition-colors ${on ? "justify-end bg-ink" : "justify-start bg-edge"}`}
      >
        <span className={`h-5 w-5 rounded-full ${on ? "bg-canvas" : "bg-ink-subtle"}`} />
      </span>
    </button>
  );
}
