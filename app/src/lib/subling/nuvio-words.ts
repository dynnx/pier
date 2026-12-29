import { loadNuvioState } from "@/lib/nuvio/nuvio-client";

const KEY = "pier.words.nuvio-account";

/**
 * A place of the Nuvio account, as the word journey and the level map name it. A sign-in that ran
 * out leaves no account behind; the words still belong to the last one.
 */
export function ofNuvio(place: string): string {
  const id = loadNuvioState().session?.user?.id;
  try {
    const last = localStorage.getItem(KEY) ?? "";
    if (id && id !== last) localStorage.setItem(KEY, id);
    return `${place}@${id ?? last}`;
  } catch {
    return `${place}@${id ?? ""}`;
  }
}
