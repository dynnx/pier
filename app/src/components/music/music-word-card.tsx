import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { askSubling } from "@/lib/subling/host";
import type { FlowWord } from "./flow/flow-lyrics";

type Meaning = { word: string; line: string } | "failed" | null;

const translate = async (text: string, tl: string) =>
  (await askSubling<{ text?: string }>({ type: "translate", text, sl: "auto", tl })).text ?? "";

/** What a pressed word means, on its own and in its line, asked from Subling's own engine. */
export function MusicWordCard({
  word,
  target,
  onClose,
}: {
  word: FlowWord;
  target: string;
  onClose: () => void;
}) {
  const t = useT();
  const card = useRef<HTMLDivElement>(null);
  const [meaning, setMeaning] = useState<Meaning>(null);
  useEffect(() => {
    let alive = true;
    setMeaning(null);
    Promise.all([translate(word.word, target), translate(word.line, target)]).then(
      ([one, line]) => alive && setMeaning(one ? { word: one, line } : "failed"),
      () => alive && setMeaning("failed"),
    );
    return () => {
      alive = false;
    };
  }, [word, target]);
  useEffect(() => {
    const press = (event: PointerEvent) => {
      if (!card.current?.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  const below = word.rect.bottom + 190 < window.innerHeight;
  const left = Math.max(16, Math.min(word.rect.left, window.innerWidth - 336));
  return (
    <div
      ref={card}
      className="music-word-card"
      role="dialog"
      aria-label={word.word}
      style={
        below
          ? { left, top: word.rect.bottom + 10 }
          : { left, bottom: window.innerHeight - word.rect.top + 10 }
      }
    >
      <strong dir="auto">{word.word}</strong>
      <p aria-live="polite" dir="auto">
        {meaning === null ? "…" : meaning === "failed" ? t("studio.music.noMeaning") : meaning.word}
      </p>
      {meaning && meaning !== "failed" && meaning.line && <small dir="auto">{meaning.line}</small>}
    </div>
  );
}
