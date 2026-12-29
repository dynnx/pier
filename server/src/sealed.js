// A small list the server keeps for itself, in one encrypted file. It can hold addresses with a
// sign-in in them, so it is sealed with the same key as the settings.
import { join } from "node:path";
import { readOrStop, stepAside, writeSafe } from "./files.js";
import { readKey, seal, unseal } from "./store.js";

/** Takes one thing out of a list. When it is gone already, the others stay. */
export function drop(list, item) {
  const at = list.indexOf(item);
  if (at >= 0) list.splice(at, 1);
}

export async function openSealed(data, name, empty, log = console, retryMs = 30_000) {
  const path = join(data, name);
  const key = await readKey(data);
  let value = empty;
  const bytes = await readOrStop(path);
  if (bytes) {
    try {
      value = { ...empty, ...unseal(key, name, bytes) };
    } catch {
      log.warn(`${name} could not be read and was put aside.`);
      await stepAside(path);
    }
  }
  let busy = null;
  let again = false;
  let later;
  async function write() {
    let refused;
    do {
      again = false;
      refused = null;
      await writeSafe(path, seal(key, name, value)).catch((error) => (refused = error));
      if (refused) log.error(`Saving ${name} failed: ${refused.code ?? refused.name}`);
    } while (again);
    busy = null;
    // It would be gone after a restart, so it is written again until the disk takes it.
    if (refused) later = setTimeout(save, retryMs).unref();
  }
  /** Writes what is in `value` now. Calls that come while it writes become one more write. */
  function save() {
    clearTimeout(later);
    again = true;
    busy ??= write();
    return busy;
  }
  return { value, save };
}
