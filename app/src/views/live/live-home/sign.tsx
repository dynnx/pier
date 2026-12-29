import { useState } from "react";
import type { IptvChannel } from "@/lib/iptv/types";
import { LOGO_FILTER, useLogoTone } from "@/lib/logo-tone";
import { channelInitials } from "../studio/channel-tile";

/** A channel's own sign, turned light when it was drawn for a white page; its letters without one. */
export function Sign({ channel, name }: { channel: Pick<IptvChannel, "logo">; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const logo = channel.logo && failed !== channel.logo ? channel.logo : null;
  const tone = useLogoTone(logo);
  return (
    <span className="on-sign" aria-hidden="true">
      {logo ? (
        <img
          src={logo}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          data-ready={tone !== null || undefined}
          style={tone && tone !== "light" ? { filter: LOGO_FILTER[tone] } : undefined}
          onError={() => setFailed(logo)}
        />
      ) : (
        <b>{channelInitials(name)}</b>
      )}
    </span>
  );
}
