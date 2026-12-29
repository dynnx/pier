import { useEffect, useState } from "react";
import { ArrivedLock } from "@/components/arrived-lock";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { onKidExitAsked, type KidExitRequest, type SwitchOptions } from "@/lib/kid-lock";
import type { GrownUpPin } from "@/lib/grown-up-pin";
import { useT, useUiLanguage } from "@/lib/i18n";
import { pinCheck } from "@/lib/pin-tries";
import type { Profile } from "@/lib/profiles";

/**
 * Asks for the parent PIN when something other than a menu wants to leave a kid's profile, such as
 * a paired phone, and always for a grown-up's PIN where the child has no parent PIN, also when its
 * age is to change. Above everything, as the picker or Big Picture may be open.
 */
export function KidExit({
  activeId,
  hash,
  askFor,
  lockedBy,
  find,
  awaited,
  editing,
  name,
  parent,
  toList,
  select,
}: {
  activeId: string | null;
  hash: string | null;
  /** What is asked for without a parent PIN. */
  askFor: () => GrownUpPin | null;
  /** Whose lock stands there while the PIN is only on another device. */
  lockedBy: () => Profile | null;
  find: (id: string) => Profile | null;
  /** It has a parent PIN on another device and none here yet. */
  awaited: boolean;
  /** Its settings are open. */
  editing: boolean;
  name: string;
  /** Whose profile a grown-up sets that PIN from. */
  parent: string;
  toList: () => void;
  select: (id: string, opts: SwitchOptions) => boolean;
}) {
  const t = useT();
  const language = useUiLanguage();
  const [request, setRequest] = useState<KidExitRequest | null>(null);
  useEffect(() => onKidExitAsked(setRequest), []);
  useEffect(() => setRequest(null), [activeId]);
  const close = () => setRequest(null);
  const ask = request && !hash ? askFor() : null;
  const owner = request && !hash && !ask ? lockedBy() : null;
  const allow = (who?: string | null) => {
    if (!request) return;
    close();
    if ("id" in request) select(request.id, { parent: true, unlocked: request.unlocked });
    else request.change(who);
  };
  if (request && owner)
    return (
      <ArrivedLock
        owner={owner}
        target={"id" in request ? find(request.id) : null}
        parent={parent}
        onSuccess={() => allow()}
        onCancel={close}
      />
    );
  if (!hash && awaited && (request || editing) && !ask)
    return (
      <KidPinSetup
        name={name}
        parent={parent}
        toList={() => {
          close();
          toList();
        }}
        onCancel={request ? close : undefined}
      />
    );
  if (!(hash || ask) || !request) return null;
  return (
    <ParentalPinModal
      mode={{
        kind: "unlock",
        onUnlock: () => allow(ask?.who?.()),
        onCancel: close,
      }}
      verify={hash ? pinCheck(hash) : ask!.verify}
      reason={
        hash
          ? undefined
          : t("Only a grown-up can do this. Enter {names}'s PIN.", {
              names: new Intl.ListFormat(language, { type: "disjunction" }).format(ask!.names),
            })
      }
      kids
      onTop
    />
  );
}

/**
 * Stands in front of a kid's profile from another device until it has a parent PIN here too. Whoever
 * reads it may be the child, so it sets nothing: a grown-up does that from their own profile.
 */
export function KidPinSetup({
  name,
  parent,
  toList,
  onCancel = toList,
}: {
  name: string;
  parent: string;
  toList: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  return (
    <ParentalPinModal
      mode={{
        kind: "note",
        action: t("Choose a profile"),
        onAction: () => toList(),
        onCancel: () => onCancel(),
      }}
      reason={t(
        "This profile needs a parent PIN on this device. Only a grown-up can set it: open the profile “{parent}” and edit “{name}” there.",
        { name, parent },
      )}
      kids
      onTop
    />
  );
}
