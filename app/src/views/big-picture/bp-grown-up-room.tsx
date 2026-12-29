import type { ComponentType } from "react";
import { BpGrownUpPage } from "./bp-grown-up-page";
import type { GrownUpRoom } from "./bp-grown-up-rooms";
import { BpLocked } from "./bp-locked";
import {
  BpAudiobooks,
  BpBooks,
  BpDownloads,
  BpExtensions,
  BpGitHub,
  BpPhone,
  BpSites,
  BpTogether,
} from "./bp-routes";
import { BpOfflineSwitch } from "./offline/bp-offline";

const PAGES: Record<GrownUpRoom, ComponentType> = {
  "more-account": BpGitHub,
  "more-audiobooks": BpAudiobooks,
  "more-books": () => (
    <BpLocked tab="manga">
      <BpOfflineSwitch first="book">
        <BpBooks />
      </BpOfflineSwitch>
    </BpLocked>
  ),
  "more-downloads": BpDownloads,
  "more-extensions": BpExtensions,
  "more-phone": BpPhone,
  "more-sites": BpSites,
  "more-together": BpTogether,
};

/** One of those rooms. A button elsewhere can still lead a child to it, so it asks first. */
export function BpGrownUpRoom({ kind }: { kind: GrownUpRoom }) {
  const Page = PAGES[kind];
  return (
    <BpGrownUpPage key={kind}>
      <Page />
    </BpGrownUpPage>
  );
}
