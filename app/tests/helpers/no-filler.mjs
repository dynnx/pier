/** In place of lib/skip-filler in the suites that are about something else. */
export const noFiller = {
  FILLER_WAIT_MS: 0,
  subscribeFillerFound: () => () => {},
  fillerFoundVersion: () => 0,
  forgetFiller: () => {},
  isFillerEpisode: async () => false,
  knownFiller: () => () => false,
  findFiller: async () => false,
  findFillerSoon: async () => {},
};
