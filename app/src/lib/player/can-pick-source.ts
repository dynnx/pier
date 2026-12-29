import { hasOneSource } from "./one-source";

/**
 * If the player's bar has "Choose another source". A downloaded film has it too: what is on the
 * disk is one source of several. Only what comes from one place alone (hasOneSource) has none. A
 * live channel has the TV Guide there, which a guest of Watch together does not steer.
 */
export function canPickSource(of: {
  live: boolean;
  metaId: string | undefined;
  guideAllowed: boolean;
}): boolean {
  return of.live ? of.guideAllowed : !hasOneSource(of.metaId);
}
