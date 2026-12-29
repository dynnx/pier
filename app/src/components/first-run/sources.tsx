import { HardDrive, Magnet, Wifi } from "lucide-react";
import {
  sourcesAsked,
  type Source,
  type SourceAnswer,
  type TorrentHow,
} from "@/lib/first-run/sources";
import { useT } from "@/lib/i18n";
import { isPierWeb } from "@/lib/web/flag";
import { Pick } from "./pick";

/** The same signs as on the page of an anime. */
export const SOURCE: Record<Source, [name: string, Icon: typeof Wifi]> = {
  torrents: ["Torrent streaming", Magnet],
  online: ["Online streaming", Wifi],
  local: ["Local library", HardDrive],
};

/** Who sees what, for the way that is chosen. */
export const howText = (how: TorrentHow | undefined): string =>
  isPierWeb()
    ? "In a browser, torrents play through a debrid service only."
    : how === "debrid"
      ? "The service gets the file, so others in the torrent don't see your internet address. Connect it in Settings."
      : "Played directly, others in the torrent can see your internet address.";

/** "Where should Pier play from?", with one more question for torrents. */
export function SourcesBody({
  value: { kinds, how },
  onToggle,
  onHow,
}: {
  value: SourceAnswer;
  onToggle: (kind: Source) => void;
  onHow: (how: TorrentHow) => void;
}) {
  const t = useT();
  const way = (id: TorrentHow, name: string) => (
    <Pick
      role="radio"
      className="su-seg-item"
      on={how === id}
      data-how={id}
      onClick={() => onHow(id)}
    >
      {name}
    </Pick>
  );
  return (
    <div className="su-stack">
      <div className="su-picks">
        {sourcesAsked().map((kind, n) => {
          const [name, Icon] = SOURCE[kind];
          return (
            <Pick
              key={kind}
              first={!n}
              on={kinds.includes(kind)}
              data-source={kind}
              onClick={() => onToggle(kind)}
            >
              <Icon size={18} strokeWidth={1.9} aria-hidden />
              {t(name)}
            </Pick>
          );
        })}
      </div>
      {kinds.includes("torrents") && (
        <div className="su-line su-how su-come">
          {!isPierWeb() && (
            <div className="su-seg" role="radiogroup" aria-label={t("How torrents play")}>
              {way("debrid", t("I have a debrid service"))}
              {way("direct", t("Play directly"))}
            </div>
          )}
          <p role="status">{t(howText(how))}</p>
        </div>
      )}
    </div>
  );
}
