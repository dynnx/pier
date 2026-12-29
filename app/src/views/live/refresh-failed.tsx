import { useT } from "@/lib/i18n";

/** Says that the channels are the ones from before, until a new copy comes in. */
export function RefreshFailed({ failed, className }: { failed: boolean; className: string }) {
  const t = useT();
  if (!failed) return null;
  return (
    <p role="status" className={`text-[12.5px] text-ink-muted ${className}`}>
      {t("Couldn't refresh the channels. Showing the last ones.")}
    </p>
  );
}
