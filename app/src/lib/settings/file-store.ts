import { invoke } from "@tauri-apps/api/core";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Set while the file could not be read and the app has no settings: then the file wins later. */
export const FILE_WINS_KEY = "harbor.settings-file.wins";
const READ_AGAIN_MS = [200, 800];
let keepFile = false;

/** The app's saves leave the file alone for this start, so its settings are not lost. */
function leaveFile(): void {
  keepFile = true;
  try {
    if (localStorage.getItem("harbor.settings") === null) localStorage.setItem(FILE_WINS_KEY, "1");
  } catch {
    // Nothing can be written then, and nothing is lost either.
  }
}

export async function readSettingsFile(): Promise<string | null> {
  if (!isTauri) return null;
  // Without the profiles the settings of a separate one belong to nobody yet.
  if (localStorage.getItem("harbor.durable-store.unread") === "empty") leaveFile();
  for (const wait of [...READ_AGAIN_MS, null]) {
    try {
      return (await invoke<string | null>("settings_read")) ?? null;
    } catch (error) {
      if (wait === null) console.error("[settings] The settings on disk could not be read", error);
      else await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  leaveFile();
  return null;
}

let writes: Promise<void> = Promise.resolve();

export function writeSettingsFile(content: string, options?: { strict?: boolean }): Promise<void> {
  if (!isTauri) return Promise.resolve();
  if (keepFile && !options?.strict) return Promise.resolve();
  keepFile = false;
  localStorage.removeItem(FILE_WINS_KEY);
  const write = writes.then(async () => {
    await invoke("settings_write", { content });
  });
  // A failed write must not poison the queue. Ordinary autosaves remain
  // best-effort, but an explicit backup restore must report disk failures.
  writes = write.catch(() => {
    console.error("[settings] Could not save settings to disk");
  });
  return options?.strict ? write : writes;
}
