import { activeProfileId } from "@/lib/active-profile-id";
import { chooseAction, getConfirmActionState } from "@/lib/confirm-action";
import { t } from "@/lib/i18n/translate";
import { formatBytes } from "@/lib/together/source-descriptor";
import { downloadsSnapshot, removeDownload } from "./downloads-store";

/** The player lets go of the file a moment after it closed, on Windows a little later still. */
const TRIES_MS = [2000, 5000, 15_000];

type Answer = { deleteWatchedDownloads?: boolean; deleteWatchedAgreed?: boolean };
type Finished = { profile: string; answer: (change: Answer) => void };

let open: string | null = null;
/** Finished films that wait for a yes, by download: another one may get the same name later. */
const finished = new Map<string, Finished>();
let due = false;
let asking = false;

/** Says which film the player has open, so that one begun again is never deleted. */
export function notePlaying(url: string | null): void {
  open = url;
  if (due && url === null) askSoon();
}

const savedCopy = (url: string) =>
  downloadsSnapshot().find(
    (item) => item.status === "done" && item.kind !== "ebook" && item.path === url,
  );

/**
 * "Delete after I finish watching", for a copy saved in Downloads. Up to 1.6.0 the switch deleted
 * none of them, so who had it on then is asked before the first one goes.
 */
export function finishedWatching(
  url: string,
  agreed: boolean,
  answer: Finished["answer"],
  wait = TRIES_MS,
): void {
  if (agreed) {
    void removeWatchedCopy(url, wait);
    return;
  }
  const copy = savedCopy(url);
  if (!copy) return;
  finished.set(copy.id, { profile: activeProfileId(), answer });
  due = true;
  askSoon(wait);
}

function askSoon(wait = TRIES_MS): void {
  // The next episode opens right after the last one closed. The question waits for the end of all.
  setTimeout(() => void ask(wait), wait[0]);
}

async function ask(wait: number[]): Promise<void> {
  if (!due || asking || open) return;
  // Another question is on the screen. It is answered first.
  if (getConfirmActionState().open) return askSoon(wait);
  const profile = activeProfileId();
  const saved = new Map(downloadsSnapshot().map((item) => [item.id, item]));
  for (const [id, one] of finished)
    if (one.profile !== profile || saved.get(id)?.status !== "done") finished.delete(id);
  due = false;
  const copies = [...finished.keys()].map((id) => saved.get(id)!);
  if (copies.length === 0) return;
  const { answer } = finished.get(copies[0].id)!;
  const size = copies.reduce((sum, one) => sum + (one.totalBytes || one.receivedBytes || 0), 0);
  asking = true;
  const yes = await chooseAction({
    title: t("Delete downloads you've finished watching?"),
    message: [
      t("This was switched on before, but it didn't work until now."),
      ...(size > 0
        ? [t("Finished: {count} ({size})", { count: copies.length, size: formatBytes(size) })]
        : []),
    ].join("\n"),
    confirmLabel: t("Delete finished ones"),
    refuseLabel: t("Keep them"),
    destructive: true,
  });
  asking = false;
  // Closed: they stay, and the next finished one asks again.
  if (yes === null) return;
  answer(yes ? { deleteWatchedAgreed: true } : { deleteWatchedDownloads: false });
  finished.clear();
  if (yes) for (const one of copies) void removeCopy(one, [0, ...wait.slice(1)]);
}

export async function removeWatchedCopy(url: string, tries = TRIES_MS): Promise<void> {
  const copy = savedCopy(url);
  if (copy) await removeCopy(copy, tries);
}

async function removeCopy({ id, path }: { id: string; path: string }, tries: number[]) {
  for (const ms of tries) {
    await new Promise((done) => setTimeout(done, ms));
    if (open === path) return;
    const kept = await removeDownload(id, { protectedPaths: () => (open ? [open] : []) }).then(
      () => false,
      () => true,
    );
    if (!kept || !downloadsSnapshot().some((item) => item.id === id && item.status === "done"))
      return;
  }
}
