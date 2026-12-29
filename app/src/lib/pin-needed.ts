/**
 * In the place of a PIN's hash: this profile had a PIN where it came from, and none was set on this
 * device yet. Nothing that is typed ever fits it, so all that asks for a PIN stays shut, and choosing
 * the profile asks for a new one.
 */
export const PIN_NEEDED = "needed";

/**
 * The same for a profile that came by the sync while its PIN is on another device. A new PIN may be
 * set here only once one of the ways in was taken (cloud/unlock.ts).
 */
export const PIN_ELSEWHERE = "elsewhere";

export const pinIsNeeded = (
  profile: { passwordHash?: string | null } | null | undefined,
): boolean => profile?.passwordHash === PIN_NEEDED;

export const pinIsElsewhere = (
  profile: { passwordHash?: string | null } | null | undefined,
): boolean => profile?.passwordHash === PIN_ELSEWHERE;

/** Whether somebody can prove with a PIN of their own that this is their profile. */
export const hasPin = (profile: { passwordHash?: string | null }): boolean =>
  !!profile.passwordHash && !pinIsNeeded(profile) && !pinIsElsewhere(profile);
