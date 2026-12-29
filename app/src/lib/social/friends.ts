import { socialGet, socialPost } from "./client";
import type { PresenceStatus } from "./presence";

export type FriendEdge = { id: string; status: string; requesterId?: string; addresseeId?: string };
export type Friend = {
  id?: string;
  handle: string;
  alias: string;
  avatarUrl?: string;
  slogan?: string;
  online?: boolean;
  presence?: PresenceStatus;
  status?: string;
};
export type PendingRequest = {
  edgeId: string;
  from: { handle: string; alias: string; avatarUrl?: string };
  slogan?: string;
  createdAt: string;
};

export function sendFriendRequest(handle: string): Promise<{ edge: FriendEdge }> {
  return socialPost("/social/friends/request", { handle: handle.trim().toLowerCase() });
}

/** An answer to a request is given up on after this long, so that it can be given again. */
const ANSWER_MS = 20_000;

export function acceptFriend(edgeId: string): Promise<{ edge: FriendEdge }> {
  return socialPost(
    `/social/friends/${encodeURIComponent(edgeId)}/accept`,
    undefined,
    AbortSignal.timeout(ANSWER_MS),
  );
}

export function declineFriend(edgeId: string): Promise<{ ok: boolean }> {
  return socialPost(
    `/social/friends/${encodeURIComponent(edgeId)}/decline`,
    undefined,
    AbortSignal.timeout(ANSWER_MS),
  );
}

export function removeFriend(handle: string): Promise<{ ok: boolean }> {
  return socialPost("/social/friends/remove", { handle: handle.trim().toLowerCase() });
}

export function fetchFriends(signal?: AbortSignal): Promise<Friend[]> {
  return socialGet<{ friends?: Friend[] } | Friend[]>("/social/friends", signal).then((d) =>
    Array.isArray(d) ? d : (d.friends ?? []),
  );
}

export function fetchPendingRequests(signal?: AbortSignal): Promise<PendingRequest[]> {
  return socialGet<{ pending?: PendingRequest[] } | PendingRequest[]>(
    "/social/friends/pending",
    signal,
  ).then((d) => (Array.isArray(d) ? d : (d.pending ?? [])));
}
