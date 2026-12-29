import type { ReactNode, Ref } from "react";

export function SectionHead({
  title,
  note,
  action,
  onAction,
  actionRef,
  slotRef,
}: {
  title: string;
  note?: ReactNode;
  action?: string;
  onAction?: () => void;
  actionRef?: Ref<HTMLButtonElement>;
  /** Where another row may put its button. */
  slotRef?: Ref<HTMLSpanElement>;
}) {
  return (
    <header className="spg-head">
      <h2>{title}</h2>
      {note && <p>{note}</p>}
      <span ref={slotRef} className="spg-head-slot" />
      {action && (
        <button type="button" ref={actionRef} onClick={onAction}>
          {action}
        </button>
      )}
    </header>
  );
}
