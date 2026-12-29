import { useEffect, useState } from "react";
import { hasPin } from "./pin-needed";

const KEY = "harbor.profiles.kid-pin-tip.v1";

type Person = {
  isPrimary?: boolean;
  passwordHash?: string | null;
  kid?: { parentPinHash: string | null } | null;
};

/** A child's profile was made here or came from another device. The list of profiles has a word about it, once. */
export function noteNewKid(): void {
  try {
    if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, "due");
  } catch {}
}

/** Whether a child is here that nobody's PIN stands in front of, and nothing was said about it yet. */
function kidPinTipDue(people: readonly Person[]): boolean {
  const child = (one: Person) => !one.isPrimary && !!one.kid;
  return (
    localStorage.getItem(KEY) === "due" &&
    people.some((one) => child(one) && !one.kid!.parentPinHash) &&
    !people.some((one) => !child(one) && hasPin(one))
  );
}

/** Settled when the list opens: it stands there for that one time. */
export function useKidPinTip(people: readonly Person[], childIsHere: boolean): boolean {
  const [due] = useState(() => !childIsHere && kidPinTipDue(people));
  useEffect(() => {
    if (due) localStorage.setItem(KEY, "said");
  }, [due]);
  return due;
}
