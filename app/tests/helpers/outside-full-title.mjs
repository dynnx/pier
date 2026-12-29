/** For tests with their own import list: an episode list that is not in a full screen title. */
export const outsideFullTitle = (layout = "grid", EpisodeTools = ({ children }) => children) => ({
  "./studio/full-episode-card": {
    EpisodeTools,
    FullEpisodeLine: () => null,
    FullPreview: () => null,
    UpNext: () => null,
  },
  "./studio/full-title": {
    useEpisodeLayout: () => [layout, () => {}],
    useFullTitle: () => false,
    useStripCardWidth: () => 244,
  },
  "./anime-source/title-sources": {
    TitleSources: ({ children }) => children,
    titleEpisode: (play) => ({ play }),
  },
});
