import { invoke, isTauri } from "@tauri-apps/api/core";
import { linkName, linkStatus } from "@/lib/tv-link/port";

let own: string | null = null;

/** What this device calls itself to the others; empty where it has no name. */
export async function deviceName(): Promise<string> {
  if (linkStatus() === "on") return linkName();
  if (own === null && isTauri())
    own = await invoke<{ name: string }>("harbor_lan_identity").then(
      ({ name }) => name,
      () => "",
    );
  return own ?? "";
}
