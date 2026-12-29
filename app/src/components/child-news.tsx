import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { lockTime } from "@/components/arrived-lock";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useNewPin } from "@/components/profile-picker/new-pin";
import { RecoveryCodeWindow } from "@/components/recovery-code-window";
import {
  childQuestion,
  grantChild,
  keepChild,
  pinNews,
  pinNewsSeen,
  stillAsked,
  type ChildQuestion,
} from "@/lib/cloud/children";
import { gitHubNow } from "@/lib/cloud/github-time";
import { isChild, LOCK } from "@/lib/cloud/locks";
import { loadRosterBook, rosterVersion, subscribeRosterBook } from "@/lib/cloud/roster-shelf";
import { lookAtGitHub } from "@/lib/cloud/runner";
import { cloudState, subscribeCloud } from "@/lib/cloud/session";
import {
  hasPinElsewhere,
  needsCode,
  noted,
  noteUnknown,
  noteOffered,
  unlock,
  unlockNotice,
  unlockQuestion,
  wasOffered,
  type UnlockQuestion,
} from "@/lib/cloud/unlock";
import { chooseAction, getConfirmActionState } from "@/lib/confirm-action";
import { anyGrownUpPin, grownUpCheck, parentPinFor, type GrownUpPin } from "@/lib/grown-up-pin";
import { useT, useUiLanguage } from "@/lib/i18n";
import { letKidChange } from "@/lib/kid-changed";
import { keptPins } from "@/lib/kept-pin";
import { pinCheck } from "@/lib/pin-tries";
import { useProfiles, type Profile } from "@/lib/profiles";

/** How long after Pier opened or came to the front something may still be asked. */
const FRONT_MS = 60_000;

const syncedAt = () => cloudState().syncedAt;

/**
 * Asks a grown-up what other devices want to know: whether one of them may open a profile whose PIN
 * is here, and what counts of a child's profile that was deleted or loosened there. It also tells about
 * PINs that were or can be set elsewhere, and offers what is missing here. One at a time, when Pier opens or comes to the front.
 */
export function ChildNews({ busy }: { busy: boolean }) {
  const { profiles, activeProfile, sessionUnlockedIds, pickerOpen, updateProfile, deleteProfile } =
    useProfiles();
  const t = useT();
  const language = useUiLanguage();
  const version = useSyncExternalStore(subscribeRosterBook, rosterVersion, rosterVersion);
  // GitHub's time is known from the first round on.
  const synced = useSyncExternalStore(subscribeCloud, syncedAt, syncedAt);
  // Restarted each time Pier comes to the front; what was closed without an answer waits for that.
  const [front, setFront] = useState(() => Date.now());
  const [closed, setClosed] = useState(0);
  const [pin, setPin] = useState<{
    ask: GrownUpPin;
    done: (who: string | null) => void;
  } | null>(null);
  /** What is offered in a window of its own: a PIN for this device, or a recovery code. */
  const [offer, setOffer] = useState<"pin" | "code" | null>(null);
  const asking = useRef(false);
  const [round, setRound] = useState(0);
  const people = useRef(profiles);
  people.current = profiles;

  useEffect(() => {
    const seen = () => {
      if (document.visibilityState !== "visible") return;
      setFront(Date.now());
      // Somebody may stand at another device and wait to be let in.
      if (Object.keys(loadRosterBook().items).some((key) => key.startsWith(LOCK)))
        void lookAtGitHub();
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);

  const id = activeProfile?.id ?? null;
  const grownUp = !!activeProfile && (activeProfile.isPrimary || !activeProfile.kid);
  // Somebody who has just been chosen is at the screen as well.
  useEffect(() => setFront(Date.now()), [id]);

  const doIt = (question: ChildQuestion, who: string | null) => {
    if (!stillAsked(question, people.current)) return;
    const child = people.current.find((one) => one.id === question.profile)!;
    grantChild(child.id, who);
    if (question.change === "gone") deleteProfile(child.id);
    else updateProfile(child.id, { kid: letKidChange(child.kid!) });
  };

  const keep = (question: ChildQuestion) => {
    if (!stillAsked(question, people.current)) return;
    const { kid } = people.current.find((one) => one.id === question.profile)!;
    keepChild(question.profile);
    if (question.change === "gone" || !kid) return;
    updateProfile(question.profile, { kid: { ...kid, changed: undefined } });
  };

  /** Whose PIN lets another device open this profile: its own, or a grown-up's for a child's. */
  const pinFor = (one: Profile): GrownUpPin | null =>
    isChild(one)
      ? (anyGrownUpPin(people.current, undefined, keptPins()) ??
        parentPinFor(people.current, one.kid))
      : { names: [one.name], verify: pinCheck(one.passwordHash!) };

  const answerUnlock = (question: UnlockQuestion, allows: boolean) => {
    const one = people.current.find((other) => other.id === question.profile);
    const ask = allows && one ? pinFor(one) : null;
    if (!allows) unlock.answer(question, false, people.current);
    else if (ask) setPin({ ask, done: () => unlock.answer(question, true, people.current) });
  };

  /** What the lock of a profile has to say, before anything else. */
  const lockNews = (over: () => void): boolean => {
    const book = loadRosterBook();
    const time = gitHubNow();
    const question = unlockQuestion(book, people.current, time);
    if (question) {
      if (question.unknown) {
        void chooseAction({
          title: t("This profile isn't on this device yet. Sync and try again."),
          message: "",
          confirmLabel: t("OK"),
          single: true,
        }).then(() => {
          noteUnknown(question);
          over();
        });
        return true;
      }
      const device = question.from || t("Another device");
      void chooseAction({
        title: question.name
          ? t("Allow {device} to open {name}'s profile?", { device, name: question.name })
          : isChild(people.current.find((one) => one.id === question.profile)!)
            ? t("Allow {device} to leave this child's profile?", { device })
            : t("Allow {device} to open a profile?", { device }),
        message: question.name && !question.itself ? t("A child's profile is open there.") : "",
        confirmLabel: t("Allow"),
        refuseLabel: t("Don't allow"),
      }).then((answer) => {
        if (answer === null) setClosed(front);
        else answerUnlock(question, answer);
        over();
      });
      return true;
    }
    const notice = unlockNotice(book, time);
    if (!notice) return false;
    void chooseAction({
      title: t(
        notice.opens
          ? "{device} can open {name}'s profile from {time}."
          : "{device} can set a new PIN for {name} from {time}.",
        {
          device: notice.from || t("Another device"),
          name: notice.name,
          time: lockTime(language, notice.ends),
        },
      ),
      message: "",
      confirmLabel: t("Stop it"),
      refuseLabel: t("OK"),
    }).then((answer) => {
      if (answer) unlock.stop(notice);
      else if (answer === false) noted(notice);
      else setClosed(front);
      over();
    });
    return true;
  };

  /** What the profile that is open still lacks here. */
  const lacks = (): "pin" | "code" | null => {
    const one = activeProfile!;
    const book = loadRosterBook();
    const { ask } = grownUpCheck(profiles, one, sessionUnlockedIds, undefined, keptPins());
    if (ask) return null;
    if (hasPinElsewhere(book, one) && !wasOffered("pin", one.id)) return "pin";
    return needsCode(book, one) && !wasOffered("code", one.id) ? "code" : null;
  };

  useEffect(() => {
    if (busy || pickerOpen || !grownUp || pin || offer || asking.current || closed === front)
      return;
    if (document.visibilityState !== "visible" || Date.now() - front > FRONT_MS) return;
    if (getConfirmActionState().open) return;
    const over = () => {
      asking.current = false;
      setRound((n) => n + 1);
    };
    asking.current = true;
    if (lockNews(over)) return;
    asking.current = false;
    const book = loadRosterBook();
    const news = pinNews(book, profiles);
    const question = news ? null : childQuestion(book, profiles);
    if (!news && !question) {
      const missing = lacks();
      if (missing === "code") setOffer("code");
      if (missing !== "pin") return;
      asking.current = true;
      void chooseAction({
        title: t("This profile has a PIN on another device. Set one here too?"),
        message: "",
        confirmLabel: t("Set PIN"),
        refuseLabel: t("Not now"),
      }).then((answer) => {
        if (answer === null) setClosed(front);
        else if (answer) setOffer("pin");
        else noteOffered("pin", activeProfile!.id);
        over();
      });
      return;
    }
    asking.current = true;
    if (news) {
      const name = profiles.find((one) => one.id === news.profile)!.name;
      void chooseAction({
        title: news.from
          ? t("A PIN was set for {name} on {device}.", { name, device: news.from })
          : t("A PIN was set for {name} on another device.", { name }),
        message: "",
        confirmLabel: t("OK"),
        single: true,
      }).then(() => {
        pinNewsSeen(news.id);
        over();
      });
      return;
    }
    const { name, change, from: device, age } = question!;
    const gone = change === "gone";
    const grown = change === "grown";
    const line = gone
      ? device
        ? t("{name} was removed on {device}.", { name, device })
        : t("{name} was removed on another device.", { name })
      : grown
        ? device
          ? t("{name} was made a grown-up's profile on {device}.", { name, device })
          : t("{name} was made a grown-up's profile on another device.", { name })
        : device
          ? t("{name}'s age limit was changed to {age} on {device}.", {
              name,
              age: change.age,
              device,
            })
          : t("{name}'s age limit was changed to {age} on another device.", {
              name,
              age: change.age,
            });
    void chooseAction({
      title: line,
      message: gone ? t("Remove it here too?") : t("Do the same here?"),
      confirmLabel: gone ? t("Remove") : t("Do the same"),
      refuseLabel: gone ? t("Keep") : grown ? t("Keep the limits") : t("Keep {age}", { age }),
      destructive: gone,
    }).then((answer) => {
      if (answer === null) setClosed(front);
      else if (!answer) keep(question!);
      else {
        const child = people.current.find((one) => one.id === question!.profile);
        // Any grown-up's PIN; a parent PIN only where none of them has one.
        const ask =
          anyGrownUpPin(people.current, undefined, keptPins()) ??
          parentPinFor(people.current, child?.kid);
        if (ask) setPin({ ask, done: (who) => doIt(question!, who) });
        else doIt(question!, null);
      }
      over();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, synced, front, closed, round, busy, pickerOpen, grownUp, pin, offer, profiles]);

  const endOffer = (done: boolean) => {
    if (done) noteOffered(offer!, activeProfile!.id);
    else setClosed(front);
    setOffer(null);
  };
  if (offer === "pin" && activeProfile)
    return <FirstPin profile={activeProfile} onDone={endOffer} />;
  if (offer === "code" && activeProfile)
    return (
      <RecoveryCodeWindow profile={activeProfile} onDone={(answer) => endOffer(answer !== null)} />
    );

  if (!pin) return null;
  const { ask, done } = pin;
  return (
    <ParentalPinModal
      mode={{
        kind: "unlock",
        onUnlock: () => {
          done(ask.who?.() ?? null);
          setPin(null);
        },
        onCancel: () => {
          setClosed(front);
          setPin(null);
        },
      }}
      verify={ask.verify}
      reason={
        ask.names.length > 0
          ? t("Only a grown-up can do this. Enter {names}'s PIN.", {
              names: new Intl.ListFormat(language, { type: "disjunction" }).format(ask.names),
            })
          : t("Ask a grown-up to enter the parent PIN.")
      }
    />
  );
}

/** A PIN for this device too, in the grown-up's own profile. */
function FirstPin({ profile, onDone }: { profile: Profile; onDone: (done: boolean) => void }) {
  const t = useT();
  const { save } = useNewPin(profile, true);
  return (
    <ParentalPinModal
      mode={{
        kind: "set",
        onSet: async (pin) => {
          await save(pin);
          onDone(true);
        },
        onCancel: () => onDone(false),
      }}
      reason={t("Choose a PIN for {name} on this device.", { name: profile.name })}
    />
  );
}
