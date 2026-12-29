import { VoiceMark } from "@/components/icons/voice-icons";
import type { Voices } from "@/lib/stream-voices";

export function DubSubPill({
  kind,
  size = "sm",
  wrap = false,
}: {
  kind: Voices;
  size?: "sm" | "md";
  /** In a narrow column, where the words of some languages need two lines. */
  wrap?: boolean;
}) {
  return (
    <VoiceMark
      kind={kind}
      size={size === "md" ? 16 : 15}
      className={`font-medium text-ink ${wrap ? "max-w-full leading-tight *:min-w-0 *:hyphens-auto *:break-words" : "shrink-0 whitespace-nowrap leading-none"} ${size === "md" ? "text-[13px]" : "text-[12px]"}`}
    />
  );
}
