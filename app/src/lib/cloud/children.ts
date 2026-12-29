import { hasPin } from "@/lib/pin-needed";
import { readLocalRoster } from "@/lib/profile-sync/roster-store";
import { changeText, markFor, type ChildChange, type PinNews } from "./child-change";
import { loadRosterBook, saveRosterBook } from "./roster-shelf";
import type { RosterBook } from "./roster";

/** What another device did to a child's profile here, while a grown-up hasn't answered yet. */
export type ChildQuestion = {
  /** The profile on this device. */
  profile: string;
  name: string;
  change: ChildChange;
  /** The device it was done on. Empty where nobody knows. */
  from: string;
  /** The age that counts here. */
  age: number;
};

type Child = {
  id: string;
  name: string;
  kid?: { age: number; changed?: { kid: { age: number } | null } } | null;
};

function changeFor(book: RosterBook, { id, kid }: Child): ChildChange | null {
  if (!kid) return null;
  if (book.asking[book.ids[id]]) return "gone";
  if (!kid.changed) return null;
  if (!kid.changed.kid) return "grown";
  // Only the evening limit differs: that one never comes by this way.
  return kid.changed.kid.age === kid.age ? null : { age: kid.changed.kid.age };
}

/** The next thing to ask a grown-up here, one at a time. */
export function childQuestion(book: RosterBook, people: readonly Child[]): ChildQuestion | null {
  for (const child of people) {
    const id = book.ids[child.id];
    const change = id && !book.granted[child.id] ? changeFor(book, child) : null;
    if (!change) continue;
    const from = markFor(book.items, id, change)?.from ?? "";
    return { profile: child.id, name: child.name, change, from, age: child.kid!.age };
  }
  return null;
}

/** Whether this is still what is asked. Another device may have answered in the meantime. */
export const stillAsked = (question: ChildQuestion, people: readonly Child[]): boolean => {
  const book = loadRosterBook();
  const child = people.find((one) => one.id === question.profile);
  if (!child || book.granted[child.id]) return false;
  const change = changeFor(book, child);
  return change !== null && changeText(change) === changeText(question.change);
};

const synced = (book: RosterBook): boolean => Object.keys(book.ids).length > 0;

/**
 * A child's profile is about to change or go with this grown-up's PIN: the other devices may do the
 * same without asking. `who`: the profile here whose PIN it was; null where none was given.
 */
export function grantChild(profile: string, who: string | null | undefined): void {
  const book = loadRosterBook();
  if (!who || !synced(book)) return;
  saveRosterBook({ ...book, granted: { ...book.granted, [profile]: { who } } });
}

/** What another device did to this child doesn't count: it is as here again, everywhere. */
export function keepChild(profile: string): void {
  const book = loadRosterBook();
  saveRosterBook({ ...book, granted: { ...book.granted, [profile]: { keep: true } } });
}

/** Somebody typed a new PIN here. Only the first one of a grown-up is news to the other devices. */
export function noteNewPin(profile: string): void {
  const before = readLocalRoster().find((one) => one.id === profile);
  if (before && (hasPin(before) || (before.kid && !before.isPrimary))) return;
  const book = loadRosterBook();
  saveRosterBook({ ...book, pinSet: { ...book.pinSet, [profile]: { since: null } } });
}

/** A first PIN of another device, for the notice about it. */
export const pinNews = (book: RosterBook, people: readonly { id: string }[]): PinNews | null =>
  book.pinNews.find((news) => people.some((one) => one.id === news.profile)) ?? null;

export function pinNewsSeen(id: string): void {
  const book = loadRosterBook();
  saveRosterBook({ ...book, pinNews: book.pinNews.filter((news) => news.id !== id) });
}
