import { useEffect, useMemo, useRef } from "react";
import { SublingLayer, type SublingTile } from "@/components/player/subling-layer";
import { hashStr } from "@/lib/feed/daily-rows-types";
import type { SlotChannel } from "@/lib/multiview/store";
import type { TileBridge } from "@/lib/multiview/tile-bridge";
import { useActiveKid } from "@/lib/profiles";
import type { PlayerSrc } from "@/lib/view";

/** Subling over one tile, as over a channel that is watched alone. */
export function TileSubling({
  bridge,
  channel,
  showChrome,
  tile,
  reload,
}: {
  bridge: TileBridge;
  channel: SlotChannel;
  showChrome: boolean;
  tile: SublingTile;
  reload: () => void;
}) {
  const child = useActiveKid() != null;
  const bridgeRef = useRef(bridge);
  const { id, name, url, group, userAgent } = channel;
  const src = useMemo<PlayerSrc>(
    () => ({
      meta: {
        // The address can have a password in it, and this name is kept.
        id: `iptv:${id ?? hashStr(url)}`,
        type: "tv",
        name,
        description: group ? `Live channel: ${group}` : "Live channel",
      },
      url,
      title: name,
      isLive: true,
      headers: userAgent ? { "User-Agent": userAgent } : undefined,
    }),
    [id, name, url, group, userAgent],
  );

  // The stream's own lines go over to Subling, and come back when it goes.
  useEffect(() => {
    bridge.setSubVisible(false);
    return () => bridge.setSubVisible(true);
  }, [bridge]);

  return (
    <SublingLayer
      bridgeRef={bridgeRef}
      src={src}
      showChrome={showChrome}
      seekTo={bridge.seek}
      playPauseToggle={() =>
        bridge.mediaElement?.()?.paused ? void bridge.play() : bridge.pause()
      }
      reload={reload}
      child={child}
      together={false}
      questionOpen={false}
      tile={tile}
    />
  );
}
