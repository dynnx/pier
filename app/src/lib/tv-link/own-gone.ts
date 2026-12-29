import { setItemWithRecovery } from "@/lib/storage-recovery";

// What somebody took off here, by the key of the store it was in. Only that may leave the sync
// file; something that is merely missing may come from a store that was lost.

const KEY = "harbor.own.gone.v1";
const KEPT = 2000;

type Log = Record<string, Record<string, number>>;

function read(): Log {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Log) : {};
  } catch {
    return {};
  }
}

export const takenOff = (store: string): Record<string, number> => ({ ...read()[store] });

export function saveTakenOff(store: string, gone: Record<string, number>): void {
  const log = read();
  const ids = Object.keys(gone);
  if (ids.length === 0 && !log[store]) return;
  const kept = ids.sort((a, b) => gone[b] - gone[a]).slice(0, KEPT);
  if (kept.length > 0) log[store] = Object.fromEntries(kept.map((id) => [id, gone[id]]));
  else delete log[store];
  setItemWithRecovery(KEY, JSON.stringify(log));
}

export function rememberTakenOff(store: string, id: string): void {
  saveTakenOff(store, { ...takenOff(store), [id]: Date.now() });
}
