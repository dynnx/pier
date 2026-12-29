import { listOwner } from "@/lib/own-lists";
import type { ViewActions } from "@/lib/view";
import { loadStoredSettings } from "@/lib/settings/load";
import { metaOf } from "./guide";
import { toPlay } from "./look-up";
import { slotAt, type OwnChannel, type Slot } from "./schedule";
import type { OwnTune } from "./tune";

const LOOK_UP_MS = 8000;

/** What a tune stands for now: the channel can have changed since. */
export const slotOf = (channel: OwnChannel, tune: OwnTune): Slot | null =>
  slotAt(channel, tune.slot);

/**
 * Plays it through Pier's normal source choice, as if the person had pressed Play on that title.
 * `still` says whether that is wanted by the time the title was looked up.
 */
export async function openTune(
  channel: OwnChannel,
  tune: OwnTune,
  openPicker: ViewActions["openPicker"],
  still: () => boolean = () => true,
): Promise<void> {
  const slot = slotOf(channel, tune);
  if (!slot) return;
  const owner = listOwner();
  const plain = {
    meta: metaOf(slot.item),
    episode:
      slot.season === undefined || slot.episode === undefined
        ? undefined
        : { season: slot.season, episode: slot.episode },
  };
  const late = new Promise<typeof plain>((done) => setTimeout(() => done(plain), LOOK_UP_MS));
  const found = await Promise.race([
    toPlay(slot, loadStoredSettings().tmdbKey ?? "").catch(() => plain),
    late,
  ]);
  if (still() && listOwner() === owner)
    openPicker(found.meta, found.episode, { autoPlay: true, ownChannel: tune });
}
