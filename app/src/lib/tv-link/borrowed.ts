import {
  activeProfileId,
  isNuvioProviderActive,
  profilesHere,
  stremioProfileId,
} from "@/lib/active-profile-id";
import { stremioAccountOf } from "@/lib/stremio-session";

/**
 * Whether the open profile uses a store here that is another person's: the add-ons and watchlist
 * of the one it shares Stremio with, the settings and keys everybody on Shared has together, or
 * what this device has once for all. Its own file may have been changed on a device where it has a
 * store of its own, so none of that is carried out here: the other one would lose it, and then,
 * through their file, on every device.
 */
export function borrows(what: "account" | "settings" | "device"): boolean {
  if (isNuvioProviderActive()) return false;
  const me = activeProfileId();
  const people = profilesHere();
  if (!people.some(({ id }) => id === me)) return false;
  if (what === "account") return stremioProfileId() !== me;
  const users = what === "device" ? people : people.filter((one) => one.settingsLinked !== false);
  const first = users.find((one) => one.isPrimary) ?? users[0];
  return users.some(({ id }) => id === me) && first.id !== me;
}

/**
 * Whether somebody else here is signed in to the Stremio account of the open profile as well. What
 * changes in it then says nothing about who did it. Someone who only picked this account is not
 * meant: that is known, see `borrows`.
 */
export function accountOfTwo(): boolean {
  if (isNuvioProviderActive() || borrows("account")) return false;
  const people = profilesHere();
  const mine = stremioAccountOf(activeProfileId());
  if (!mine) return false;
  return people.some(({ id, shareStremioWith }) => {
    if (id === activeProfileId()) return false;
    if (shareStremioWith && people.some((one) => one.id === shareStremioWith)) return false;
    const theirs = stremioAccountOf(id);
    return !!theirs && (theirs.authKey === mine.authKey || (!!mine.id && theirs.id === mine.id));
  });
}
