/**
 * The rooms no menu shows on a child's profile. Account, Downloads and Phone remote are the
 * grown-up's, nobody rates what the others carry, and in a party anyone can be there.
 */
export const GROWN_UP_ROOMS = [
  "more-account",
  "more-audiobooks",
  "more-books",
  "more-downloads",
  "more-extensions",
  "more-phone",
  "more-sites",
  "more-together",
] as const;

export type GrownUpRoom = (typeof GROWN_UP_ROOMS)[number];

export const isGrownUpRoom = (kind: string): kind is GrownUpRoom =>
  (GROWN_UP_ROOMS as readonly string[]).includes(kind);
