import { readSublingLanguages } from "../host";
import { sublingLanguages, subscribeSublingLanguages } from "../languages";
import { otherProfiles, sublingOwned } from "../owner";
import { isUntouchedPair, withPairFromElsewhere, type SublingTv } from "./config";

type Stored = { sublingTv?: Partial<SublingTv> };

/**
 * Takes over the languages chosen on another device as soon as they arrive. Without this the TV
 * would hold on to its own pair and write that back over the shared one when Subling starts.
 */
export function followSublingPair(
  stored: () => Stored,
  save: (patch: { sublingTv: SublingTv }) => void,
  read: () => Promise<void> = readSublingLanguages,
): () => void {
  const take = () => {
    const sublingTv = withPairFromElsewhere(stored(), sublingLanguages());
    if (sublingTv) save({ sublingTv });
  };
  let starting = true;
  let live = true;
  const stop = subscribeSublingLanguages(() => {
    if (!starting) take();
  });
  void read()
    .catch(() => {})
    .then(() => {
      starting = false;
      // What is there at the start may be the choice of someone else on this TV.
      const shared = !sublingOwned() && otherProfiles().length > 0;
      if (live && !shared && isUntouchedPair(stored())) take();
    });
  return () => {
    live = false;
    stop();
  };
}
