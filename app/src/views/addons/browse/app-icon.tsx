import { useState } from "react";
import type { AddonFamily } from "@/lib/addons-store/link-kind";
import aidoku from "@/assets/made-for/aidoku.png";
import cloudstream from "@/assets/made-for/cloudstream.png";
import lnreader from "@/assets/made-for/lnreader.png";
import mangayomi from "@/assets/made-for/mangayomi.png";
import nuvio from "@/assets/made-for/nuvio.webp";
import pier from "@/assets/made-for/pier.png";
import seanime from "@/assets/made-for/seanime.png";
import stremio from "@/assets/made-for/stremio.png";

/**
 * The icons of the apps add-ons are made for, only shown to name the app. Where each comes from is
 * in THIRD-PARTY-NOTICES.txt. Grayjay's licence doesn't let others ship its files, so its icon is
 * read from its own project, at one fixed version. Sora has no icon that may be used.
 */
const ICONS: Partial<Record<AddonFamily, string>> = {
  stremio,
  android: cloudstream,
  script: nuvio,
  aidoku,
  seanime,
  lnreader,
  mangayomi,
  harbor: pier,
  grayjay:
    "https://raw.githubusercontent.com/futo-org/grayjay-android/d14a96fc9db93fe225ff4622aa0091e1a5d0e1ac/app/src/main/ic_launcher-playstore.png",
};

/** Always beside the app's name, so it says nothing to a screen reader. */
export function AppIcon({ family }: { family: AddonFamily }) {
  const [failed, setFailed] = useState(false);
  const src = ICONS[family];
  return (
    <span className="ab-app" data-app={family} aria-hidden>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="ab-app-letter">{family[0]!.toUpperCase()}</span>
      )}
    </span>
  );
}
