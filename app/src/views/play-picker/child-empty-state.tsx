import { useState } from "react";
import { ChildFilterQuestion } from "@/components/child-filter-question";
import { useT } from "@/lib/i18n";
import { EmptyState } from "./empty-states";

/** Nothing for the child to play. `byFilter`: there would be, without the saved filter. */
export function ChildEmptyState({ message, byFilter }: { message: string; byFilter: boolean }) {
  const t = useT();
  const [asks, setAsks] = useState(false);
  const action = { label: t("Turn off the filter"), onClick: () => setAsks(true) };
  return (
    <>
      <EmptyState message={message} action={byFilter ? action : undefined} />
      {byFilter && asks && <ChildFilterQuestion onClose={() => setAsks(false)} />}
    </>
  );
}
