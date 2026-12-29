import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useTvFocusScope } from "@/lib/keyboard-navigation";
import { useSettings } from "@/lib/settings";
import type { ScoredStream } from "@/lib/streams/types";
import { P2pConfirmModal } from "@/views/play-picker/p2p-confirm-modal";

/** Asks before something pasted in the search joins a torrent. Lies over the whole search. */
export function TorrentQuestion({
  meta,
  title,
  card,
  onYes,
  onNo,
}: {
  meta: Meta;
  title: string;
  card: HTMLElement | null;
  onYes: () => void;
  onNo: () => void;
}) {
  const t = useT();
  const { update } = useSettings();
  const root = useRef<HTMLDivElement>(null);
  const no = useRef(onNo);
  no.current = onNo;
  useTvFocusScope(true, root);

  // Escape closes the question, not the whole search. With TV navigation on, the scope does that.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      no.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={t("Stream this via peer-to-peer?")}
      data-tv-focus-scope="true"
      className="fixed inset-0 z-[120]"
    >
      <P2pConfirmModal
        meta={meta}
        stream={named(title)}
        hasDebrid={false}
        onConfirm={(remember) => {
          if (remember) update({ torrentYes: true });
          onYes();
        }}
        onCancel={onNo}
      />
    </div>,
    // Inside the search, so the keyboard stays in it.
    card?.closest("[data-search-overlay]") ?? document.body,
  );
}

/** Only the name of something pasted is known. */
const named = (title: string): ScoredStream =>
  ({ title, audio: { codec: "Other", channels: 0 }, codec: "Other" }) as ScoredStream;
