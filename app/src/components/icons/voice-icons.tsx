import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { Voices } from "@/lib/stream-voices";

/** Pier's own drawings, on lucide's grid: words under a picture, a voice, and both. */
const DRAWN: Record<Voices, ReactNode> = {
  sub: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="3" />
      <path d="M6.5 12.2h11M9 15.9h6" />
    </>
  ),
  dub: (
    <>
      <rect x="8" y="2.5" width="8" height="11.5" rx="4" />
      <path d="M4.75 11.5a7.3 7.3 0 0 0 14.5 0M12 18.5v3M1.7 5.5V9M22.3 5.5V9" />
    </>
  ),
  dual: (
    <>
      <path d="M9.5 19h-4a3 3 0 0 1-3-3V6.5a3 3 0 0 1 3-3h13a3 3 0 0 1 2.7 1.7M6.5 11H10M6.5 14.8H9" />
      <rect x="14.75" y="8.2" width="5" height="7.6" rx="2.5" />
      <path d="M12.2 14a5.05 5.05 0 0 0 10.1 0M17.25 19.1v2.4" />
    </>
  ),
};

export function VoiceIcon({
  kind,
  size = 16,
  strokeWidth = 2,
  className = "",
}: {
  kind: Voices;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      data-voice-icon={kind}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      {DRAWN[kind]}
    </svg>
  );
}

const WORDS: Record<Voices, string> = { sub: "Sub", dub: "Dub", dual: "Sub and Dub" };

/** The icon with its word, and the language where it is known. */
export function VoiceMark({
  kind,
  language,
  size = 16,
  className = "",
}: {
  kind: Voices;
  language?: string;
  size?: number;
  className?: string;
}) {
  const t = useT();
  return (
    <span data-voice={kind} className={`inline-flex items-baseline gap-1.5 ${className}`}>
      <VoiceIcon kind={kind} size={size} className="self-center" />
      <span>{t(WORDS[kind])}</span>
      {language && <span className="font-normal text-ink-subtle">{t(language)}</span>}
    </span>
  );
}
