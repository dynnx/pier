import { useT } from "@/lib/i18n";
import { READING_SOUND_NAMES } from "@/lib/reading-sounds/names";
import { setReadingSoundPrefs, useReadingSoundPrefs } from "@/lib/reading-sounds/prefs";

export function ReadingSoundSettings() {
  const t = useT();
  const { sound, volume } = useReadingSoundPrefs();
  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <div
        role="group"
        aria-label={t("Reading sounds")}
        className="grid grid-cols-4 gap-1 rounded-xl bg-elevated/60 p-1"
      >
        {READING_SOUND_NAMES.map(({ id, label }) => {
          const picked = (sound ?? "off") === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={picked}
              onClick={() => setReadingSoundPrefs({ sound: id === "off" ? null : id })}
              className={`min-w-0 rounded-lg px-1 py-2 text-xs font-semibold transition-colors ${picked ? "bg-accent/15 text-accent" : "text-ink-muted hover:text-ink"}`}
            >
              {t(label)}
            </button>
          );
        })}
      </div>
      <label
        className={`flex flex-col gap-2 text-[13px] font-medium text-ink ${sound ? "" : "opacity-50"}`}
      >
        <span className="flex items-center justify-between gap-2">
          {t("Volume")}
          <span className="tabular-nums text-ink-muted">{volume}%</span>
        </span>
        <input
          type="range"
          min={5}
          max={100}
          step={5}
          value={volume}
          disabled={!sound}
          aria-label={t("Volume")}
          className="reader-slider w-full"
          onChange={(e) => setReadingSoundPrefs({ volume: Number(e.target.value) })}
        />
      </label>
      <p className="text-[11.5px] leading-snug text-ink-subtle">
        {t("Quiet while a video or read-aloud plays.")}
      </p>
    </div>
  );
}
