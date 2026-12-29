import { useState } from "react";
import { Button } from "@/components/studio";
import { downloadText } from "@/lib/download-text";
import { useT } from "@/lib/i18n";
import { notesLink, packNotes, type NotesSet } from "@/lib/together/notes";
import { useTogether } from "@/lib/together/provider";

const fileName = (set: NotesSet) => {
  const at = set.episode === null ? "" : ` S${set.season ?? 1}E${set.episode}`;
  const title =
    set.title
      .replace(/[\\/:*?"<>|]+/g, " ")
      .trim()
      .slice(0, 80) || "Pier";
  return `${title}${at} - notes.txt`;
};

/** Your own notes of one title as a link, or as a file when they are too many for one. */
export function NotesShare({ set }: { set: NotesSet }) {
  const t = useT();
  const { displayName } = useTogether();
  const [done, setDone] = useState<"link" | "failed" | null>(null);
  const packed = packNotes(set, displayName);
  const link = notesLink(packed);
  const say = (what: "link" | "failed") => {
    setDone(what);
    setTimeout(() => setDone(null), what === "link" ? 1600 : 4000);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {link && (
        <Button
          size="sm"
          className="min-w-[92px] text-[13px]"
          onClick={() =>
            void navigator.clipboard.writeText(link).then(
              () => say("link"),
              () => say("failed"),
            )
          }
        >
          {done === "link" ? t("Copied") : t("Copy link")}
        </Button>
      )}
      <Button
        size="sm"
        className="text-[13px]"
        onClick={() =>
          void downloadText(fileName(set), packed, ["txt"], "Pier", {
            nativeFailure: "throw",
          }).catch(() => say("failed"))
        }
      >
        {t("Save as a file")}
      </Button>
      {done === "failed" && (
        <span role="status" className="text-[13px] text-danger">
          {t("That did not work. Try again.")}
        </span>
      )}
    </div>
  );
}
