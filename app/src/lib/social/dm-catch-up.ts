import type { DmMessage, DmMessagePage } from "./dm";

type Page = Pick<DmMessagePage, "messages" | "nextCursor">;
type FetchPage<P extends Page> = (cursor?: string) => Promise<P>;
/** Messages between two known ones that were not read yet, from `cursor` down to `until`. */
type Gap = { cursor: string; until: DmMessage };

const PAGES_PER_LOOK = 10;

/** True when `message` stands at `other` or below it, further back in time. */
function reaches(message: DmMessage, other: DmMessage): boolean {
  return message.id === other.id || Date.parse(message.at) < Date.parse(other.at);
}

/**
 * Reads what is new in an open chat. One page is not always enough: after an hour away the newest
 * page can end above the last message read, and what lies between would never be shown. It is read
 * on until it meets that message; what can't be read now is read at the next look.
 */
export function createDmCatchUp() {
  let newest: DmMessage | null = null;
  const gaps: Gap[] = [];

  return async function look<P extends Page>(
    fetchPage: FetchPage<P>,
  ): Promise<{ page: P; messages: DmMessage[]; first: boolean }> {
    const page = await fetchPage();
    const messages = [...(page.messages ?? [])];
    const first = newest === null;
    const oldest = messages[messages.length - 1];
    if (newest && oldest && page.nextCursor && !messages.some((m) => reaches(m, newest!))) {
      gaps.push({ cursor: page.nextCursor, until: newest });
    }
    if (messages[0]) newest = messages[0];

    let left = PAGES_PER_LOOK;
    try {
      while (gaps.length > 0 && left-- > 0) {
        const gap = gaps[gaps.length - 1];
        const more = await fetchPage(gap.cursor);
        const found = more.messages ?? [];
        messages.push(...found);
        const next = more.nextCursor;
        if (!next || next === gap.cursor || found.some((m) => reaches(m, gap.until))) gaps.pop();
        else gap.cursor = next;
      }
    } catch {
      /* the gap stays noted, and is read on at the next look */
    }
    return { page, messages, first };
  };
}
