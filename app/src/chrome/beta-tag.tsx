import { IS_PIER_BETA } from "@/lib/pier-beta";

/** A quiet "Beta" after Pier's name in the menus, in the name's own colour. Nothing in the normal Pier. */
export function BetaTag({ className = "" }: { className?: string }) {
  if (!IS_PIER_BETA) return null;
  return (
    <span
      data-beta-tag
      className={`ms-1.5 font-sans text-[12px] font-medium normal-case leading-none tracking-normal opacity-60 ${className}`}
    >
      Beta
    </span>
  );
}
