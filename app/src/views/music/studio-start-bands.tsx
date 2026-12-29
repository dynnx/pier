import type { useAppleLibrary } from "@/components/music/use-apple-library";
import { SPOTIFY_LIKED_ID } from "@/lib/music/service-last";
import type { MusicBand, MusicBandContext } from "./music-band-types";
import { MusicServiceDoors } from "./music-service-doors";
import { StudioAppleRecent, StudioMusicPicks } from "./studio-music-picks";

type AppleLibrary = Pick<ReturnType<typeof useAppleLibrary>, "rows" | "status" | "refresh">;

/** The rows For you opens with in Studio. Each can be moved, renamed and hidden like the others. */
export function studioStartBands(
  ctx: MusicBandContext,
  apple: AppleLibrary,
  openWholeLibrary: () => void,
): { doors: MusicBand; recent: MusicBand; picks: MusicBand } {
  const { data, t } = ctx;
  return {
    doors: {
      key: "studio:services",
      title: "Spotify · Apple Music",
      catalog: false,
      render: () => (
        <MusicServiceDoors
          connections={ctx.connections}
          connecting={ctx.connectionsStatus === "loading"}
          home={{ rows: data.homeRows, status: data.homeStatus }}
          apple={apple}
          onOpen={(item) =>
            item.id === SPOTIFY_LIKED_ID
              ? ctx.openLibrary({ view: "spotify", spotifyKind: "liked" })
              : ctx.openItem(item, [item])
          }
          onAll={(service) => ctx.openLibrary({ view: service })}
          onConnect={ctx.openConnections}
          onRetry={(service) => (service === "spotify" ? data.reload() : apple.refresh())}
        />
      ),
    },
    recent: {
      key: "studio:apple-recent",
      title: t("studio.music.sortAdded"),
      catalog: false,
      render: (title) => (
        <StudioAppleRecent
          title={title}
          rows={apple.rows}
          onOpen={ctx.openItem}
          onViewAll={openWholeLibrary}
        />
      ),
    },
    picks: {
      key: "studio:picks",
      title: t("music.home.discover"),
      catalog: false,
      render: (title) => (
        <StudioMusicPicks
          title={title === t("music.home.discover") ? undefined : title}
          rows={data.homeRows}
          loading={data.homeStatus === "loading"}
          onOpen={ctx.openItem}
        />
      ),
    },
  };
}
