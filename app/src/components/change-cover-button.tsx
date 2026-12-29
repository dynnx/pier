import { ImageIcon } from "lucide-react";
import { useT } from "@/lib/i18n";
import { openTitleArt } from "@/lib/title-art-picker";
import type { ArtTarget } from "@/lib/title-art-sources";

/** Sits in the corner of a cover inside a `group/cover`, and shows while somebody points at it. */
export function ChangeCoverButton({ target }: { target: ArtTarget }) {
  const t = useT();
  if (!target.id) return null;
  return (
    <button
      type="button"
      aria-label={t("titleArt.changeCover")}
      title={t("titleArt.changeCover")}
      onClick={() => openTitleArt(target)}
      className="absolute bottom-2 end-2 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/65 text-white opacity-0 transition-opacity duration-150 hover:bg-black/85 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 group-hover/cover:opacity-100 motion-reduce:transition-none"
    >
      <ImageIcon size={16} aria-hidden />
    </button>
  );
}
