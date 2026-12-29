import { useState, type ReactNode } from "react";
import { popBigPicture } from "@/lib/big-picture";
import { useHeldStart } from "@/lib/kid-start";
import { kidShutReason, useKidTitle } from "@/lib/use-kids-rating";
import { useActiveKid, useProfiles } from "@/lib/profiles";
import { useView } from "@/lib/view";
import { readBpMeta } from "./bp-focus-meta";
import { useBpT } from "./bp-i18n";
import { parseBpMetaId } from "./bp-logic";
import { BpPageMessage } from "./bp-page-message";
import { BpParentPin } from "./bp-who-is-watching-pin";

/**
 * A page that a child only opens with the parent PIN, each time again. No menu of theirs has it,
 * but a button on another page can lead there.
 */
export function BpGrownUpPage({ children }: { children: ReactNode }) {
  const known = useActiveKid();
  const { activeId, activeProfile } = useProfiles();
  // Nuvio can call a profile a child's before this TV has any settings for it.
  const kid = known ?? (activeProfile?.isPrimary ? null : (activeProfile?.kid ?? null));
  if (!kid) return <>{children}</>;
  return (
    <AskFirst key={activeId} hash={kid.parentPinHash}>
      {children}
    </AskFirst>
  );
}

/**
 * The same for the page of one title of unknown rating. One PIN opens it until the profile changes.
 * A title for older viewers stays shut.
 */
export function BpKidTitle({ metaId, children }: { metaId: string; children: ReactNode }) {
  const { type, id } = parseBpMetaId(metaId);
  const seed = readBpMeta();
  const { word, open } = useKidTitle(seed?.id === id ? { ...seed, type } : { id, type });
  const hash = useActiveKid()?.parentPinHash ?? null;
  const start = useHeldStart(id);
  const { openPlayer } = useView();
  if (word === undefined) return null;
  if (word === "fits") return <>{children}</>;
  const pin = word === "unknown" ? hash : null;
  const onOpen = () => {
    open();
    if (!start) return;
    popBigPicture();
    openPlayer(start);
  };
  return <Shut hash={pin} reason={kidShutReason(word, !!pin)} onOpen={onOpen} />;
}

function AskFirst({ hash, children }: { hash: string | null; children: ReactNode }) {
  const [allowed, setAllowed] = useState(false);
  if (allowed) return <>{children}</>;
  return <Shut hash={hash} onOpen={() => setAllowed(true)} />;
}

function Shut({
  hash,
  reason,
  onOpen,
}: {
  hash: string | null;
  reason?: string;
  onOpen: () => void;
}) {
  const t = useBpT();
  const { activeProfile, openPicker } = useProfiles();
  if (!hash || !activeProfile)
    return (
      <BpPageMessage
        title={t("This page is locked")}
        body={t(reason ?? "Ask a grown-up to switch profiles.")}
        action={t("Switch profile")}
        onAction={() => openPicker()}
      />
    );
  return (
    <div className="flex h-full items-center justify-center">
      <BpParentPin
        child={activeProfile}
        hash={hash}
        reason={reason && t(reason)}
        onCancel={popBigPicture}
        onSuccess={onOpen}
      />
    </div>
  );
}
