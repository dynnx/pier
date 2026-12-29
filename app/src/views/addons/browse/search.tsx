import { useRef } from "react";
import { Search, X } from "lucide-react";
import { useT } from "@/lib/i18n";

export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  return (
    <label className="ab-search" data-search-box="">
      <Search aria-hidden />
      <input
        ref={field}
        type="search"
        value={value}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        data-tv-text-field=""
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.stopPropagation();
            onChange("");
          }
        }}
      />
      {value && (
        <button
          type="button"
          aria-label={t("Clear search")}
          onClick={() => {
            onChange("");
            field.current?.focus();
          }}
        >
          <X aria-hidden />
        </button>
      )}
    </label>
  );
}
