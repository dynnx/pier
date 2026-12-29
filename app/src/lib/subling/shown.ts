import type { Settings } from "@/lib/settings/types";

/** How Subling is for a new Pier and for somebody new in it, until they choose it. */
export const NO_SUBLING_YET = { sublingInPlayer: false, sublingAway: "new" } as const;

/** Learning on the television has a switch of its own. */
export function sublingShown(
  settings: Partial<Pick<Settings, "sublingAway">> & { sublingTv?: { on?: boolean } },
): boolean {
  return !settings.sublingAway || settings.sublingTv?.on === true;
}

/** Turning Subling on or off anywhere is a choice, so it no longer counts as not chosen. */
export function withSublingChoice(
  patch: Partial<Settings>,
  now: Pick<Settings, "sublingAway">,
): Partial<Settings> {
  if (patch.sublingInPlayer === undefined || patch.sublingAway !== undefined || !now.sublingAway)
    return patch;
  return { ...patch, sublingAway: patch.sublingInPlayer ? "" : "off" };
}
