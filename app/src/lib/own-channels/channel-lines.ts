import type { Json, SyncLine } from "@/lib/tv-link/sync";
import {
  deletedOwnChannels,
  ownChannel,
  ownChannelStore,
  placeSyncedChannels,
  readOwnChannels,
} from "./store";

const PREFIX = "channel|";
const idOf = (key: string): string => key.slice(PREFIX.length);

/**
 * The channels a person made, one value each, so that all their devices show the same thing at the
 * same time. The newest change wins. A version that doesn't know them passes them on as they are.
 */
export const ownChannelLine: SyncLine = {
  key: PREFIX,
  read: () =>
    Object.fromEntries(
      readOwnChannels().map((channel) => [
        PREFIX + channel.id,
        JSON.parse(JSON.stringify(channel)) as Json,
      ]),
    ),
  // A newer version may keep more in a channel than is read here: only its time says it changed.
  mark: (value) => (value as { at?: number } | null)?.at ?? null,
  when: (key) => ownChannel(idOf(key))?.at,
  timed: true,
  whenNew: true,
  takenOff: (key) => deletedOwnChannels()[idOf(key)] ?? null,
  store: ownChannelStore,
  write: (changes) =>
    placeSyncedChannels(
      Object.fromEntries(Object.entries(changes).map(([key, value]) => [idOf(key), value])),
    ),
};
