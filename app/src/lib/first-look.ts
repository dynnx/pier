import { invoke } from "@tauri-apps/api/core";

// The page's storage can look empty at a start although everything is still in it. What the app
// saves then goes over the real thing. So before anything of the app is loaded, an empty storage is
// compared with the disk. This file may import nothing that reads or writes the storage.

const PROFILES_KEY = "harbor.profiles.v1";
const LOOK_AGAIN_MS = [100, 300, 800];
// As long as main.tsx waits for the same file. The app then opens without it, see durable-store.ts.
const DISK_LIMIT_MS = 3000;
// The name of a page outlives loading it again, and needs no storage.
const LOADED_AGAIN = "pier-looked-again";

/** The first profile is made at the first start, so without one nothing is here. */
function isHeld(): boolean {
  try {
    return localStorage.getItem(PROFILES_KEY) !== null;
  } catch {
    return false;
  }
}

/** "new" without a file or anybody in it. One that can't be read is there, so it says "known". */
async function askDisk(limit: number): Promise<"new" | "known" | "silent"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<"silent">((resolve) => {
    timer = setTimeout(() => resolve("silent"), limit);
  });
  const answer = invoke<string | null>("user_data_read").then(
    (raw) => {
      if (raw === null) return "new";
      try {
        const file: unknown = JSON.parse(raw);
        if (file && typeof file === "object" && !(PROFILES_KEY in file)) return "new";
      } catch {
        // Damaged.
      }
      return "known";
    },
    () => "known" as const,
  );
  try {
    return await Promise.race([answer, silent]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * True when the app may start. False when the page loads once more instead. Still empty after that,
 * the storage is really gone, and durable-store.ts brings back what the disk holds.
 */
export async function storageReady(
  waits: number[] = LOOK_AGAIN_MS,
  limit = DISK_LIMIT_MS,
): Promise<boolean> {
  const isSecondLoad = window.name === LOADED_AGAIN;
  if (isSecondLoad) window.name = "";
  if (!("__TAURI_INTERNALS__" in window) || isHeld()) return true;
  if ((await askDisk(limit)) !== "known") return true;
  for (const wait of waits) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (isHeld()) return true;
  }
  if (isSecondLoad) return true;
  window.name = LOADED_AGAIN;
  window.location.reload();
  return false;
}
