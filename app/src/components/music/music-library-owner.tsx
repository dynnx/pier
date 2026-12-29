import { useEffect, useState } from "react";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import {
  activeProfileId,
  getNuvioActiveSlot,
  isNuvioProviderActive,
} from "@/lib/active-profile-id";
import { confirmAction } from "@/lib/confirm-action";
import { useT } from "@/lib/i18n";
import { hasSongsHere } from "@/lib/music/backup-library";
import {
  hasSharedLibrary,
  heardOfShared,
  mustHearOfShared,
  nuvioLibraries,
  shareLibrary,
  swapLibraries,
} from "@/lib/music/first-library";
import { initializeMusic, resetMusicForProfile } from "@/lib/music/player";
import { pinCheck } from "@/lib/pin-tries";
import { loadNuvioState, withGrownUp } from "@/lib/nuvio/nuvio-client";
import { nuvioPinCheck } from "@/lib/nuvio/nuvio-profiles";
import type { NuvioProfile } from "@/lib/nuvio/nuvio-types";
import { type Profile, useActiveKid, useProfiles } from "@/lib/profiles";

async function openLibraryAgain(): Promise<void> {
  resetMusicForProfile(true);
  await initializeMusic();
  window.dispatchEvent(new Event("harbor:music-library-changed"));
}

/** Somebody else on the Nuvio account is open, or another account. */
const PERSON_CHANGED = [
  "harbor:nuvio-profile-changed",
  "harbor:nuvio-profiles-updated",
  "harbor:account-provider-changed",
];
function useNuvioPerson(): number | null {
  const now = () => (isNuvioProviderActive() ? getNuvioActiveSlot() : null);
  const [slot, setSlot] = useState(now);
  useEffect(() => {
    const update = () => setSlot(now());
    for (const name of PERSON_CHANGED) window.addEventListener(name, update);
    return () => {
      for (const name of PERSON_CHANGED) window.removeEventListener(name, update);
    };
  }, []);
  return slot;
}

/** On a Nuvio account: who has the library that everybody there had together. */
function SharedMusicLibrary({ slot }: { slot: number }) {
  const t = useT();
  const [found, setFound] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<{ person: NuvioProfile; pins: NuvioProfile[] } | null>(null);
  useEffect(() => {
    let on = true;
    void hasSongsHere(nuvioLibraries().shared).then((songs) => on && setFound(songs));
    return () => {
      on = false;
    };
  }, []);
  const people = withGrownUp(loadNuvioState().profiles);
  if (!found || people.length === 0) return null;

  const change = async ({ profile_index: place }: NuvioProfile) => {
    setAsking(null);
    setChoosing(false);
    if (getNuvioActiveSlot() !== slot) return;
    if (!shareLibrary(place, !hasSharedLibrary(place))) return setFailed(true);
    if (place === slot) await openLibraryAgain();
  };
  const choose = async (person: NuvioProfile) => {
    setFailed(false);
    const { name, profile_index: place } = person;
    const sure = await confirmAction(
      hasSharedLibrary(place)
        ? {
            title: t("Open the library of {name} again?", { name }),
            message: t(
              "{name} gets their own library back. The shared music library stays here. Nothing is deleted.",
              { name },
            ),
            confirmLabel: t("Change"),
          }
        : {
            title: t("Give this music library to {name}?", { name }),
            message: t(
              "{name} gets the liked songs and playlists that everybody on this account had together. The library {name} has now stays, and can be opened here again.",
              { name },
            ),
            confirmLabel: t("Change"),
          },
    );
    if (!sure) return;
    const me = people.find((one) => one.profile_index === slot);
    const pins = [...new Set([me, person])].filter((one) => !!one?.pin_enabled) as NuvioProfile[];
    if (pins.length > 0) setAsking({ person, pins });
    else await change(person);
  };

  const asked = asking?.pins[0];
  return (
    <section className="music-audio-section">
      <div className="music-audio-row">
        <span>{t("Shared music library")}</span>
        <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          {choosing ? t("Cancel") : t("Change")}
        </button>
      </div>
      {choosing && (
        <div className="music-library-people" role="group" aria-label={t("Whose is it?")}>
          <p>{t("Whose is it?")}</p>
          {people.map((one) => (
            <button
              key={one.profile_index}
              type="button"
              aria-pressed={hasSharedLibrary(one.profile_index)}
              onClick={() => void choose(one)}
            >
              {one.name}
            </button>
          ))}
        </div>
      )}
      {failed && <p role="alert">{t("Preferences could not be saved. Please try again.")}</p>}
      {asking && asked && (
        <ParentalPinModal
          key={asked.profile_index}
          reason={t("Enter {name}'s PIN", { name: asked.name })}
          verify={nuvioPinCheck(asked.profile_index)}
          mode={{
            kind: "unlock",
            onUnlock: () => {
              const pins = asking.pins.slice(1);
              if (pins.length > 0) setAsking({ ...asking, pins });
              else void change(asking.person);
            },
            onCancel: () => setAsking(null),
          }}
        />
      )}
    </section>
  );
}

/** Says once where the songs are that this person had together with the others. */
export function NuvioLibraryNote({
  active,
  onOpenSettings,
}: {
  active: boolean;
  onOpenSettings: () => void;
}) {
  const t = useT();
  const kid = useActiveKid();
  const slot = useNuvioPerson();
  const [told, setTold] = useState<number | null>(null);
  useEffect(() => {
    let on = true;
    if (!active || slot === null || !mustHearOfShared(slot)) return;
    void hasSongsHere(nuvioLibraries().shared).then((songs) => {
      if (!on || !songs) return;
      setTold(slot);
      heardOfShared(slot);
    });
    return () => {
      on = false;
    };
  }, [active, slot]);
  if (slot === null || told !== slot) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-md border border-edge-soft bg-surface px-4 py-2.5 text-[13px] text-ink-muted [.media-start-inner_&]:mb-6"
    >
      <span className="min-w-0 flex-1">
        {kid
          ? t("This profile now has its own music library. Ask a grown-up for your earlier music.")
          : t("This profile now has its own music library. Your earlier music is in {place}.", {
              place: `${t("music.title")} > ${t("music.audio.title")}`,
            })}
      </span>
      {!kid && (
        <button
          type="button"
          onClick={() => {
            setTold(null);
            onOpenSettings();
          }}
          className="min-h-11 shrink-0 rounded-full px-3 text-ink transition-colors duration-200 ease-out hover:bg-elevated"
        >
          {t("Open settings")}
        </button>
      )}
    </div>
  );
}

/**
 * For songs that ended up with somebody else. A grown-up gives the open library to another person
 * and gets theirs, so nothing is lost. Both of their PINs are asked for: each gives one away.
 */
export function MusicLibraryOwner() {
  const t = useT();
  const { activeProfile: me, profiles } = useProfiles();
  const kid = useActiveKid();
  const nuvio = useNuvioPerson();
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<{ other: Profile; pins: Profile[] } | null>(null);
  const others = profiles.filter((one) => one.id !== me?.id);
  // A Nuvio account has people of its own, and its libraries go by those.
  if (nuvio !== null) return kid ? null : <SharedMusicLibrary key={nuvio} slot={nuvio} />;
  if (!me || kid || others.length === 0) return null;

  const swap = async (other: Profile) => {
    setAsking(null);
    setChoosing(false);
    if (activeProfileId() !== me.id) return;
    if (!swapLibraries(me.id, other.id)) return setFailed(true);
    await openLibraryAgain();
  };
  const choose = async (other: Profile) => {
    setFailed(false);
    const names = { me: me.name, name: other.name };
    const sure = await confirmAction({
      title: t("Give this music library to {name}?", names),
      message: t(
        "{name} gets the liked songs and playlists that are here now, and {me} gets the library of {name}. Nothing is deleted.",
        names,
      ),
      confirmLabel: t("Change"),
    });
    if (!sure) return;
    const pins = [me, other].filter((one) => one.passwordHash);
    if (pins.length > 0) setAsking({ other, pins });
    else await swap(other);
  };

  const person = asking?.pins[0];
  return (
    <section className="music-audio-section">
      <div className="music-audio-row">
        <span>{t("This music library belongs to {name}", { name: me.name })}</span>
        <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          {choosing ? t("Cancel") : t("Change")}
        </button>
      </div>
      {choosing && (
        <div className="music-library-people" role="group" aria-label={t("Whose is it?")}>
          <p>{t("Whose is it?")}</p>
          {others.map((one) => (
            <button key={one.id} type="button" onClick={() => void choose(one)}>
              {one.name}
            </button>
          ))}
        </div>
      )}
      {failed && <p role="alert">{t("Preferences could not be saved. Please try again.")}</p>}
      {asking && person?.passwordHash && (
        <ParentalPinModal
          key={person.id}
          reason={t("Enter {name}'s PIN", { name: person.name })}
          verify={pinCheck(person.passwordHash)}
          mode={{
            kind: "unlock",
            onUnlock: () => {
              const pins = asking.pins.slice(1);
              if (pins.length > 0) setAsking({ ...asking, pins });
              else void swap(asking.other);
            },
            onCancel: () => setAsking(null),
          }}
        />
      )}
    </section>
  );
}
