import type { ReactNode } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { errorText } from "@/views/settings/plugins-panel/copy";
import { familyLabel } from "../studio/words";
import { useAdding } from "./actions";
import { GetButton } from "./get-button";
import { AddonIcon } from "./icon";
import { errorOf, languageLine, type Thing } from "./things";

/** One add-on: picture, name and a line about it. The whole row opens the panel. */
export function Row({
  thing,
  open,
  last = false,
  middle,
  onInfo,
}: {
  thing: Thing;
  /** The panel shows this one. */
  open: boolean;
  /** Nothing stands under it, so no line either. */
  last?: boolean;
  middle?: ReactNode;
  onInfo: (key: string) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const { errors } = useAdding();
  const item = thing.item!;
  const error = errorOf(thing, errors);
  return (
    <li
      className="ab-row"
      data-addon={thing.key}
      data-open={open || undefined}
      data-last={last || undefined}
    >
      <button
        type="button"
        className="ab-hit"
        aria-label={item.name}
        onClick={() => onInfo(thing.key)}
      />
      <AddonIcon name={item.name} src={thing.mine?.icon ?? item.icon} />
      <span className="ab-row-text">
        <b dir="auto">{item.name}</b>
        {error !== undefined ? (
          <span className="ab-bad" role="alert">
            {errorText(t, error)}
          </span>
        ) : (
          <span dir="auto">
            {item.about ?? (languageLine(t, ui, item.langs) || familyLabel(item.family))}
          </span>
        )}
      </span>
      {middle}
      <GetButton thing={thing} />
    </li>
  );
}
