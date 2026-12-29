import { safeFetch } from "@/lib/safe-fetch";
import { cleanText } from "@/lib/tv-link/types";
import { MAX_CODE } from "./allowed";
import { readSetup, type SharedSetup } from "./read";

// Homes other people made, from one public file: {"setups":[{"title":"...","code":"..."}]}.
// There is no such file yet. Until its address is here nothing is asked for and nothing is shown.

export const SETUP_LIST: string = "";
const MOST = 60;
const LONGEST = MOST * (MAX_CODE + 200);

export type ListedSetup = { title: string; code: string; setup: SharedSetup };

/** The entries that make sense, each read as carefully as a link. */
export function readSetupList(value: unknown): ListedSetup[] {
  const list = (value as { setups?: unknown } | null)?.setups;
  if (!Array.isArray(list)) return [];
  const out: ListedSetup[] = [];
  for (const one of list.slice(0, MOST * 2) as unknown[]) {
    if (out.length >= MOST) break;
    const { title, code } = (one ?? {}) as Record<string, unknown>;
    const name = cleanText(title, 60);
    if (!name || typeof code !== "string") continue;
    const got = readSetup(code);
    if (got.ok) out.push({ title: name, code, setup: got.setup });
  }
  return out;
}

let loaded: Promise<ListedSetup[]> | null = null;

/** Empty while there is no list, without internet, and for a file that can't be read. */
export function loadSetupList(address = SETUP_LIST): Promise<ListedSetup[]> {
  if (!address) return Promise.resolve([]);
  loaded ??= safeFetch(address)
    .then(async (answer) => {
      const text = answer.ok ? await answer.text() : "";
      return text.length <= LONGEST ? readSetupList(JSON.parse(text)) : [];
    })
    .catch(() => {
      loaded = null;
      return [];
    });
  return loaded;
}
