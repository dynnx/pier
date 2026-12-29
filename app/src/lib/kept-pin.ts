import { hasPin } from "./pin-needed";

type Person = {
  name: string;
  isPrimary?: boolean;
  kid?: object | null;
  passwordHash?: string | null;
};
export type KeptPin = { name: string; passwordHash: string };

/** Stays on this device: in no backup and in no sync. */
export const KEPT_PIN_KEY = "harbor.profiles.pin-kept.v1";

/** By the same names: what the storage did not take because it is full. */
const unsaved = new Map<string, KeptPin[]>();

const withPin = (people: readonly Person[]): KeptPin[] =>
  people.flatMap((one) =>
    (one.isPrimary || !one.kid) && hasPin(one)
      ? [{ name: one.name, passwordHash: one.passwordHash! }]
      : [],
  );

/**
 * The PINs of the last grown-ups who had one here, when another device took their profiles away or
 * made them a child's. They go on counting, or a child would only have to do that there.
 */
export function keptPins(key = KEPT_PIN_KEY): KeptPin[] {
  const waiting = unsaved.get(key);
  if (waiting) return waiting;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(kept)
      ? kept.filter((one) => typeof one?.name === "string" && !!one.passwordHash)
      : [];
  } catch {
    return [];
  }
}

/** Keeps these; with none of them what is kept stays, and with null it goes. */
export function keepPins(key: string, pins: KeptPin[] | null): void {
  if (!pins) {
    unsaved.delete(key);
    localStorage.removeItem(key);
    return;
  }
  // Tried again with every change, or a restart would forget it.
  const kept = pins.length > 0 ? pins : unsaved.get(key);
  if (!kept) return;
  try {
    localStorage.setItem(key, JSON.stringify(kept));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, kept);
  }
}

/** `before`: who was here, when another device changed that. */
export function settleKeptPins(people: readonly Person[], before: readonly Person[] | null): void {
  const over = withPin(people).length > 0 || !people.some((one) => !one.isPrimary && one.kid);
  keepPins(KEPT_PIN_KEY, over ? null : withPin(before ?? []));
}
