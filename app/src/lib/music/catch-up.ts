import { listOwners, takeFromShared } from "@/lib/own-lists";
import { catchUpHiddenRecents } from "./hidden-recents";
import { flushLocalJson, localJsonUnread, readJsonStore, readLocalJson } from "./local-store";
import { changeOwnMusicList, openOwnMusicList, peekMusicList } from "./own-list";
import { musicDestinationIdentity, uniqueMusicRecents } from "./recent-identity";

type Row = Record<string, unknown>;
type Destination = Parameters<typeof musicDestinationIdentity>[0] & { at: number };

const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((one) => one && typeof one === "object") : [];
const newestFirst = (list: Row[]) => list.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
const contextOf = (one: Row) => `${one.kind}:${one.id}`;
const contextsOf = (held: unknown) => rows((held as { contexts?: unknown } | null)?.contexts);
const linksOf = (held: unknown) => rows((held as { links?: unknown } | null)?.links);
const destinationOf = (one: Row) => musicDestinationIdentity(one as unknown as Destination);
const named = (one: Row) => typeof one.name === "string" && one.name !== "";

type List = {
  store: string;
  key: string;
  kidsToo?: boolean;
  entries: (held: unknown) => Row[];
  /** Another one for each change to an entry. */
  mark: (one: Row) => string;
  /** `own` with the new ones of `shared`. */
  join: (own: unknown, fresh: Row[], shared: unknown) => unknown;
};

const LISTS: List[] = [
  {
    store: "liked-artists",
    key: "harbor.music.liked-artists.v1",
    entries: rows,
    mark: (one) => String(one.key),
    join: (own, fresh) => {
      const held = new Set(rows(own).map((one) => one.key));
      return [...fresh.filter((one) => !held.has(one.key)), ...rows(own)];
    },
  },
  {
    store: "artist-blocks",
    key: "harbor.music.artist-blocks.v1",
    kidsToo: true,
    entries: rows,
    mark: (one) => `${one.key} ${one.play === true} ${one.show === true}`,
    join: (own, fresh) => {
      const blocks = [...rows(own)];
      for (const one of fresh) {
        const at = blocks.findIndex((held) => held.key === one.key || held.match === one.match);
        if (at < 0) blocks.unshift(one);
        else
          blocks[at] = {
            ...blocks[at],
            play: blocks[at].play === true || one.play === true,
            show: blocks[at].show === true || one.show === true,
          };
      }
      return blocks;
    },
  },
  {
    store: "recent-destinations",
    key: "harbor.music.recent-destinations.v1",
    entries: (held) => rows(held).filter(named),
    mark: (one) => `${destinationOf(one)} ${one.at}`,
    join: (own, fresh) =>
      uniqueMusicRecents(
        [...fresh, ...rows(own).filter(named)] as unknown as Destination[],
        musicDestinationIdentity,
      ),
  },
  {
    store: "recent-contexts",
    key: "harbor.music.recent-contexts.v1",
    entries: contextsOf,
    mark: (one) => `${contextOf(one)} ${one.at}`,
    join: (own, fresh, shared) => {
      const contexts = new Map<string, Row>();
      for (const one of newestFirst([...fresh, ...contextsOf(own)]))
        if (!contexts.has(contextOf(one))) contexts.set(contextOf(one), one);
      const from = new Set(fresh.map(contextOf));
      const links = linksOf(shared).filter((link) => from.has(contextOf(link)));
      const keys = new Set(links.map((link) => link.key));
      return {
        contexts: [...contexts.values()],
        links: [...links, ...linksOf(own).filter((link) => !keys.has(link.key))],
      };
    },
  },
];

/** At the start: what an older version saved in the shared Music lists, for who has their own. */
export async function catchUpMusic(): Promise<void> {
  catchUpHiddenRecents();
  if (!("__TAURI_INTERNALS__" in window)) return;
  for (const { store, key, kidsToo, entries, mark, join } of LISTS) {
    await readLocalJson(store);
    // A later start tries again.
    if (localJsonUnread(store)) continue;
    const own: Array<{ id: string; marks: string[] }> = [];
    let unread = false;
    for (const id of listOwners()) {
      if (id === "default") continue;
      const list = await openOwnMusicList(store, key, id, kidsToo);
      if (list.unread || list.closed) unread = true;
      // One begun a moment ago went on from all of the shared list. What it lacks was taken off.
      else if (list.own && !list.begun) own.push({ id, marks: entries(list.held).map(mark) });
    }
    if (unread) continue;
    const shared = readJsonStore<unknown>(store, key, null);
    const all = entries(shared);
    const { fresh, owners, done } = takeFromShared(key, all.map(mark), own, kidsToo);
    const more = all.filter((one) => fresh.has(mark(one)));
    // Looked at again: it can have changed while the next person's file was opened.
    for (const id of more.length > 0 ? owners : [])
      changeOwnMusicList(store, id, peekMusicList(store, key, id, kidsToo === true), (list) =>
        join(list, more, shared),
      );
    await flushLocalJson();
    done();
  }
}
