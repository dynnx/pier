import { useState } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { MatchMoment } from "@/lib/sports/match-moments";
import "./moments.css";

/** The team it belongs to; a small card or line where there is no team or no picture of it. */
export function MomentMark({ moment, game }: { moment: MatchMoment; game: SportsGame }) {
  const logo = moment.side ? game[moment.side].logo : "";
  const [failed, setFailed] = useState("");
  if (!logo || failed === logo) return <i className="mm-dot" data-kind={moment.kind} aria-hidden />;
  return (
    <img
      className="mm-logo"
      src={logo}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed(logo)}
    />
  );
}
