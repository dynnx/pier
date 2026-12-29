import { useSyncExternalStore } from "react";

/**
 * Devices in the home that a video from outside may lead to, as `host:port`. Said once by a
 * grown-up and kept on this device only: another one is in another home, or asks for itself.
 */
export const HOME_ALLOWED_KEY = "harbor.home-allowed.v1";

const listeners = new Set<() => void>();
/** Turned off since Pier was opened: still listed, so a slip can be put right. */
const off = new Set<string>();
let held: { raw: string | null; list: string[]; off: number } | null = null;
let shown: { address: string; on: boolean }[] = [];

export function homeAllowed(): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(HOME_ALLOWED_KEY);
  } catch {}
  if (held && held.raw === raw && held.off === off.size) return held.list;
  let list: string[] = [];
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(value)) list = value.filter((one) => typeof one === "string");
  } catch {}
  held = { raw, list, off: off.size };
  shown = [...new Set([...list, ...off])]
    .sort()
    .map((address) => ({ address, on: list.includes(address) }));
  return list;
}

export function setHomeAllowed(address: string, on: boolean): void {
  const rest = homeAllowed().filter((one) => one !== address);
  if (on) off.delete(address);
  else off.add(address);
  try {
    localStorage.setItem(HOME_ALLOWED_KEY, JSON.stringify(on ? [...rest, address] : rest));
  } catch {}
  held = null;
  for (const listener of listeners) listener();
}

/** Every address with a yes, and the ones turned off since Pier was opened. */
export function homeDevices(): { address: string; on: boolean }[] {
  homeAllowed();
  return shown;
}

export function useHomeDevices(): { address: string; on: boolean }[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, homeDevices);
}
