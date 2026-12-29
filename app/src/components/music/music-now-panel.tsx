import { useMemo, type CSSProperties } from "react";
import { IconButton } from "@/components/studio";
import { MusicGlyph } from "@/components/icons/music-glyph";
import { Poster } from "@/components/poster";
import { FlowLyrics } from "@/components/music/flow/flow-lyrics";
import { useT } from "@/lib/i18n";
import { musicOriginName, useMusicPlaybackOrigin } from "@/lib/music/playback-origin";
import { requestMusicDock } from "@/lib/music/navigation";
import { isMusicLiked } from "@/lib/music/liked";
import { toggleMusicLiked } from "@/lib/music/player";
import { musicUpcoming, useMusicTransport } from "@/lib/music/transport";
import { useMusicArtworkColor } from "@/lib/music/appearance";
import { useMusicPlayback } from "@/lib/music/use-music-playback";
import { useTrackLyrics } from "@/lib/music/use-track-lyrics";
import type { MusicTrack } from "@/lib/music/types";
import { MusicArtistLink } from "./music-artist-link";
import { MusicUpNextRow } from "./music-up-next-row";
import "./music-now-playing.css";
import "./music-now-panel.css";

const NEXT_ROWS = 12;

/** What plays, beside the page: the cover, the running lines, and the songs that follow. */
export function MusicNowPanel({
  current,
  onArtist,
  onClose,
}: {
  current: MusicTrack;
  onArtist: (track: MusicTrack) => void;
  onClose: () => void;
}) {
  const t = useT();
  const player = useMusicPlayback();
  const transport = useMusicTransport();
  const origin = useMusicPlaybackOrigin();
  const lyrics = useTrackLyrics(current);
  const tint = useMusicArtworkColor(current.artwork, true);
  const liked = isMusicLiked(player.likedIds, current);
  const next = useMemo(
    () => musicUpcoming(player.queue, player.queueIndex, NEXT_ROWS),
    [player.queue, player.queueIndex, transport],
  );
  return (
    <aside
      className="music-now-side"
      aria-label={t("music.now.title")}
      style={tint ? ({ "--music-now-tint": tint.color } as CSSProperties) : undefined}
    >
      <header>
        <strong>{(origin && musicOriginName(origin)) || current.album || current.title}</strong>
        <IconButton
          label={t("common.close")}
          size="sm"
          icon={<MusicGlyph name="close" size={16} />}
          onClick={onClose}
        />
      </header>
      <div className="music-now-side-scroll">
        <div className="music-now-side-art">
          <Poster
            src={current.artwork}
            seed={`track:${current.connectorId}:${current.id}`}
            ratio="square"
            className="w-full [--poster-radius:0px]"
          />
        </div>
        <div className="music-now-side-title">
          <div>
            <h2 title={current.title}>{current.title}</h2>
            <MusicArtistLink
              name={current.artist}
              track={current}
              onArtist={(name) => onArtist({ ...current, artist: name })}
            />
          </div>
          <IconButton
            label={t(liked ? "music.unsaveTrack" : "music.saveTrack")}
            aria-pressed={liked}
            icon={<MusicGlyph name={liked ? "heart-filled" : "heart"} size={20} />}
            onClick={() => toggleMusicLiked(current)}
          />
        </div>
        {lyrics.lines.length > 0 && (
          <section className="music-now-side-lyrics">
            <h3>
              <button type="button" onClick={() => requestMusicDock("now")}>
                {t("Lyrics")}
                <MusicGlyph name="expand" size={15} />
              </button>
            </h3>
            <FlowLyrics
              lines={lyrics.lines}
              offset={lyrics.offset}
              translations={lyrics.translations}
              size={22}
              onSeek={lyrics.seek}
            />
          </section>
        )}
        {next.length > 0 && (
          <section className="music-now-side-next">
            <h3>
              {t("music.row.upNext")}
              <button type="button" onClick={() => requestMusicDock("queue")}>
                {t("music.transport.openQueue")}
              </button>
            </h3>
            <ol className="music-now-next-list">
              {next.map((track, index) => (
                <MusicUpNextRow
                  key={`${track.connectorId}:${track.id}:${index}`}
                  track={track}
                  queue={player.queue}
                  onArtist={onArtist}
                />
              ))}
            </ol>
          </section>
        )}
      </div>
    </aside>
  );
}
