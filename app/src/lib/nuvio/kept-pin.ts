import { KEPT_PIN_KEY, keepPins, keptPins, type KeptPin } from "@/lib/kept-pin";
import { getNuvioAccountId, isNuvioChild } from "./nuvio-client";
import type { NuvioProfile } from "./nuvio-types";

/** Apart from those of Pier's own people, and each account's by itself. */
const keyOf = (account: string) => `${KEPT_PIN_KEY}.nuvio.${account}`;

/**
 * The PINs of the last grown-ups of this Nuvio account who had one here, when another device removed
 * their profiles or made them a child's. They go on counting while a child is left.
 */
export function keptNuvioPins(): KeptPin[] {
  const account = getNuvioAccountId();
  return account ? keptPins(keyOf(account)) : [];
}

/** `before`: whose PIN was known here until now. A PIN that was only taken off is not kept. */
export function settleNuvioKeptPins(
  people: readonly NuvioProfile[],
  before: readonly (KeptPin & { slot: number })[],
): void {
  const account = getNuvioAccountId();
  if (!account) return;
  const grownUps = people.filter((one) => !isNuvioChild(one));
  const over = grownUps.some((one) => one.pin_enabled) || grownUps.length === people.length;
  const gone = before.filter(({ slot }) => !grownUps.some((one) => one.profile_index === slot));
  keepPins(
    keyOf(account),
    over ? null : gone.map(({ name, passwordHash }) => ({ name, passwordHash })),
  );
}
