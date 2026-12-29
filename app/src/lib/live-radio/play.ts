import { childIsOpen } from "@/lib/child-open";
import { activeProfileId } from "@/lib/active-profile-id";
import {
  getMusicState,
  musicRequest,
  pauseMusicPlayer,
  playMusic,
  subscribeMusic,
} from "@/lib/music/player";
import { isOffline } from "@/lib/offline-mode";
import { onSleepTimer } from "@/lib/sleep-timer-store";
import { countPlay, stationsById } from "./directory";
import {
  isAdultStation,
  isRadioTrack,
  radioStationId,
  stationForChild,
  stationPlace,
  stationTrack,
  type Station,
} from "./stations";
import {
  countsPlays,
  noteStartedStation,
  refreshSavedStations,
  rememberStation,
  stationOfTrack,
} from "./store";

export type StationFailure = "offline" | "child" | "gone" | "directory";

let counted = "";
let latest = 0;

/** Null once the player has it. From there on the player says what goes wrong. */
export async function playStation(
  station: Station,
  language: string,
): Promise<StationFailure | null> {
  const mine = ++latest;
  if (isAdultStation(station) || (childIsOpen() && !stationForChild(station))) return "child";
  if (isOffline()) return "offline";
  if (!station.url) {
    // A favorite from another device: only its name travelled.
    const request = musicRequest();
    const person = activeProfileId();
    const overtaken = () =>
      mine !== latest ||
      person !== activeProfileId() ||
      (request !== musicRequest() && !isRadioTrack(getMusicState().current));
    let found: Station | undefined;
    try {
      [found] = await stationsById([station.id]);
    } catch {
      return overtaken() ? null : "directory";
    }
    if (overtaken()) return null;
    if (!found) return "gone";
    refreshSavedStations([found]);
    station = found;
    if (childIsOpen() && !stationForChild(station)) return "child";
  }
  noteStartedStation(station);
  counted = "";
  if (!childIsOpen() && countsPlays()) countPlay(station.id);
  await playMusic(stationTrack(station, stationPlace(station, language)));
  return null;
}

/** For as long as the app is open: what really played is remembered, and the sleep timer ends it. */
subscribeMusic(() => {
  const { current, phase } = getMusicState();
  if (!current || phase !== "playing" || !isRadioTrack(current)) {
    // Nothing is there for a moment while the profile changes, and then the same station goes on.
    if (current && !isRadioTrack(current)) counted = "";
    return;
  }
  const id = radioStationId(current);
  if (id === counted) return;
  counted = id;
  rememberStation(stationOfTrack(current));
});
onSleepTimer(() => {
  if (isRadioTrack(getMusicState().current)) pauseMusicPlayer();
});
