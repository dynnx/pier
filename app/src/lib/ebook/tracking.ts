import { activeProfileId, activeProfileIsPrimary, profilesHere } from "@/lib/active-profile-id";
import { anilistRequest } from "@/lib/anilist/client";
import { getSession } from "@/lib/anilist/session";
import type { MediaListStatus } from "@/lib/anilist/types";
import type { EBook, RawEBook } from "./api";
import { mapEBook } from "./api";

export type EBookTracking = {
  entryId?: number;
  status: MediaListStatus;
  progress: number;
  progressVolumes: number;
  sync: "local" | "pending" | "synced";
};

export type EBookListGroup = {
  status: MediaListStatus;
  entries: Array<{ ebook: EBook; tracking: EBookTracking }>;
};

const KEY = "harbor.ebook.tracking.v1";
const LEGACY_KEY = "harbor.novel.tracking.v1";
const DEFAULT: EBookTracking = {
  status: "PLANNING",
  progress: 0,
  progressVolumes: 0,
  sync: "local",
};

const ENTRY = `query ($id: Int) {
  Media(id: $id, type: MANGA) {
    mediaListEntry { id status progress progressVolumes }
  }
}`;

const SAVE = `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $progressVolumes: Int) {
  SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, progressVolumes: $progressVolumes) {
    id status progress progressVolumes
  }
}`;

const COLLECTION = `query ($userId: Int) {
  MediaListCollection(userId: $userId, type: MANGA) {
    lists {
      status
      isCustomList
      entries {
        id status progress progressVolumes
        media {
          id title { english romaji native }
          coverImage { extraLarge large }
          bannerImage description(asHtml: false) startDate { year }
          status genres chapters volumes averageScore siteUrl format
          staff(perPage: 10, sort: RELEVANCE) { edges { role node { name { full } } } }
        }
      }
    }
  }
}`;

type Tracked = Record<string, EBookTracking>;

const parse = (text: string | null): Tracked => {
  try {
    return (JSON.parse(text ?? "{}") ?? {}) as Tracked;
  } catch {
    return {};
  }
};

/**
 * The marks were once kept for everybody together. The main profile gets them, but with several
 * people here nobody knows whose a waiting one is, so it is not sent to an AniList account.
 */
function adoptShared(profile: string): void {
  const shared = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
  if (shared === null || !activeProfileIsPrimary()) return;
  if (profile === "default" && profilesHere().length > 0) return;
  const marks = parse(shared);
  if (profilesHere().length > 1)
    for (const mark of Object.values(marks)) if (mark?.sync === "pending") mark.sync = "local";
  const own = parse(localStorage.getItem(`${KEY}.${profile}`));
  localStorage.setItem(`${KEY}.${profile}`, JSON.stringify({ ...marks, ...own }));
  localStorage.removeItem(KEY);
  localStorage.removeItem(LEGACY_KEY);
}

/** Per profile, like the AniList sign-in these marks are sent with. */
function all(profile = activeProfileId()): Tracked {
  try {
    if (profile === activeProfileId()) adoptShared(profile);
    return parse(localStorage.getItem(`${KEY}.${profile}`));
  } catch {
    return {};
  }
}

function persist(id: string, value: EBookTracking, profile = activeProfileId()): EBookTracking {
  localStorage.setItem(`${KEY}.${profile}`, JSON.stringify({ ...all(profile), [id]: value }));
  window.dispatchEvent(new CustomEvent("harbor:ebook-tracking", { detail: id }));
  return value;
}

export function getEBookTracking(id: string): EBookTracking {
  return { ...DEFAULT, ...all()[id] };
}

/** Changed here and not on AniList yet, so what AniList says is older. */
const isPending = (id: string, profile: string): boolean => all(profile)[id]?.sync === "pending";

export async function fetchEBookTracking(ebook: EBook): Promise<EBookTracking> {
  if (!ebook.anilistId || !getSession()) return getEBookTracking(ebook.id);
  const profile = activeProfileId();
  const data = await anilistRequest<{
    Media: { mediaListEntry: Omit<EBookTracking, "sync"> | null } | null;
  }>(ENTRY, { id: ebook.anilistId });
  const entry = data.Media?.mediaListEntry;
  return entry && !isPending(ebook.id, profile)
    ? persist(ebook.id, { ...entry, sync: "synced" }, profile)
    : getEBookTracking(ebook.id);
}

export async function saveEBookTracking(
  ebook: EBook,
  patch: Partial<Pick<EBookTracking, "status" | "progress" | "progressVolumes">>,
): Promise<EBookTracking> {
  const next = { ...getEBookTracking(ebook.id), ...patch };
  if (!ebook.anilistId) return persist(ebook.id, { ...next, sync: "local" });
  if (!getSession()) return persist(ebook.id, { ...next, sync: "pending" });
  const profile = activeProfileId();
  persist(ebook.id, { ...next, sync: "pending" }, profile);
  const data = await anilistRequest<{ SaveMediaListEntry: Omit<EBookTracking, "sync"> }>(SAVE, {
    mediaId: ebook.anilistId,
    status: next.status,
    progress: next.progress,
    progressVolumes: next.progressVolumes,
  });
  return persist(ebook.id, { ...data.SaveMediaListEntry, sync: "synced" }, profile);
}

export async function flushPendingEBookTracking(): Promise<void> {
  if (!getSession()) return;
  const profile = activeProfileId();
  for (const [id, tracking] of Object.entries(all(profile))) {
    // The next request would go out with the sign-in of whoever was chosen meanwhile.
    if (activeProfileId() !== profile) return;
    if (tracking.sync !== "pending" || !id.startsWith("anilist:")) continue;
    const anilistId = Number(id.slice(8));
    if (!anilistId) continue;
    try {
      const data = await anilistRequest<{ SaveMediaListEntry: Omit<EBookTracking, "sync"> }>(SAVE, {
        mediaId: anilistId,
        status: tracking.status,
        progress: tracking.progress,
        progressVolumes: tracking.progressVolumes,
      });
      persist(id, { ...data.SaveMediaListEntry, sync: "synced" }, profile);
    } catch {}
  }
}

export async function fetchEBookListCollection(userId: number): Promise<EBookListGroup[]> {
  const profile = activeProfileId();
  const data = await anilistRequest<{
    MediaListCollection: {
      lists: Array<{
        status: MediaListStatus | null;
        isCustomList: boolean;
        entries: Array<{
          id: number;
          status: MediaListStatus;
          progress: number;
          progressVolumes: number;
          media: RawEBook & { format: string | null };
        }>;
      }>;
    } | null;
  }>(COLLECTION, { userId });
  const tracked = all(profile);
  const groups = new Map<MediaListStatus, EBookListGroup["entries"]>();
  for (const list of data.MediaListCollection?.lists ?? []) {
    if (list.isCustomList || !list.status) continue;
    for (const entry of list.entries) {
      if (entry.media.format !== "NOVEL") continue;
      const ebook = mapEBook(entry.media);
      const own = tracked[ebook.id];
      const waits = own?.sync === "pending";
      const tracking: EBookTracking = waits
        ? { ...own, entryId: entry.id }
        : {
            entryId: entry.id,
            status: entry.status,
            progress: entry.progress,
            progressVolumes: entry.progressVolumes,
            sync: "synced",
          };
      tracked[ebook.id] = tracking;
      const status = waits ? own.status : list.status;
      groups.set(status, [...(groups.get(status) ?? []), { ebook, tracking }]);
    }
  }
  localStorage.setItem(`${KEY}.${profile}`, JSON.stringify(tracked));
  return [...groups].map(([status, entries]) => ({ status, entries }));
}
