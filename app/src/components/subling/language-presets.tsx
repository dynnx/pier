import { useEffect } from "react";
import { Dropdown } from "@/components/dropdown";
import { Flag } from "@/components/flag";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { chooseSublingPairs, readSublingLanguages } from "@/lib/subling/host";
import {
  guessNative,
  SUBLING_LANGUAGES,
  useSublingLanguages,
  useSublingPairs,
  type SublingLanguages,
  type SublingPair,
} from "@/lib/subling/languages";

const READY_MADE = 6;
const nameOf = (code: string) => SUBLING_LANGUAGES.find(([c]) => c === code)?.[1] ?? code;

function optionsWith(code: string) {
  const known = SUBLING_LANGUAGES.some(([c]) => c === code);
  const list = known || !code ? SUBLING_LANGUAGES : [...SUBLING_LANGUAGES, [code, code] as const];
  return list.map(([value, name]) => ({
    value,
    label: name,
    left: <Flag language={name} size="md" showLabel={false} />,
  }));
}

const samePair = (a: SublingPair, b: SublingPair) => a.target === b.target && a.native === b.native;

const notSaved = (error: unknown) =>
  console.warn("[subling] the languages could not be changed", error);

/**
 * What is being learned and what it is translated to, as pairs (Busuu style): every pair used is
 * kept, one click switches both languages, and the pairs are the same in every Pier app and in
 * Subling. Ready-made pairs for one click, and two lists for any other pair.
 */
export function SublingLanguagePresets() {
  const t = useT();
  const { settings, update } = useSettings();
  const chosen = useSublingLanguages();
  const saved = useSublingPairs();
  const native = chosen?.native ?? guessNative();
  const inUse: SublingPair | null = chosen
    ? { target: chosen.learning, native: chosen.native }
    : null;
  const yours = inUse && !saved.some((p) => samePair(p, inUse)) ? [inUse, ...saved] : saved;

  useEffect(() => {
    void readSublingLanguages().catch(() => {});
  }, []);

  const choose = (next: SublingLanguages | null) => {
    if (next && !settings.sublingInPlayer) update({ sublingInPlayer: true });
    const pair = next && { target: next.learning, native: next.native };
    // Every pair used is kept, the one it replaces too, so going back is one click.
    const kept = pair && !yours.some((p) => samePair(p, pair)) ? [...yours, pair] : yours;
    void chooseSublingPairs(next, kept).catch(notSaved);
  };
  const remove = (pair: SublingPair) =>
    void chooseSublingPairs(
      chosen,
      yours.filter((p) => !samePair(p, pair)),
    ).catch(notSaved);
  const pairName = (p: SublingPair) =>
    t("{learning} to {native}", { learning: t(nameOf(p.target)), native: t(nameOf(p.native)) });
  // The same language on both sides teaches nothing: the two change places, as in Subling.
  const learn = (learning: string) => {
    if (!learning) return choose(null);
    if (learning !== native) return choose({ learning, native });
    const other = chosen && chosen.learning !== learning ? chosen.learning : "en";
    choose({ learning, native: other === learning ? "es" : other });
  };
  const translateTo = (to: string) => {
    if (!chosen) return;
    choose({ learning: to === chosen.learning ? chosen.native : chosen.learning, native: to });
  };

  const pairs = SUBLING_LANGUAGES.filter(
    ([code]) => code !== native && !yours.some((p) => p.target === code && p.native === native),
  ).slice(0, yours.length > 1 ? 0 : READY_MADE);
  return (
    <div className="flex w-full max-w-[680px] flex-col gap-4">
      {yours.length > 0 && (
        <div role="group" aria-label={t("Your pairs")} className="flex flex-wrap gap-2">
          {yours.map((pair) => {
            const on = !!inUse && samePair(pair, inUse);
            return (
              <span key={`${pair.target}|${pair.native}`} className="inline-flex">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose({ learning: pair.target, native: pair.native })}
                  className={`min-h-11 border px-3.5 text-[15px] transition-colors ${
                    on ? "rounded-[8px]" : "rounded-l-[8px] border-r-0"
                  } ${
                    on
                      ? "border-ink bg-ink text-canvas"
                      : "border-edge-soft text-ink-muted hover:bg-elevated hover:text-ink"
                  }`}
                >
                  {pairName(pair)}
                </button>
                {!on && (
                  <button
                    type="button"
                    aria-label={t("Remove {pair}", { pair: pairName(pair) })}
                    onClick={() => remove(pair)}
                    className="min-h-11 rounded-r-[8px] border border-edge-soft px-2.5 text-[15px] text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
      <div role="group" aria-label={t("Ready-made choices")} className="flex flex-wrap gap-2">
        {pairs.map(([code, name]) => {
          const on = chosen?.learning === code;
          return (
            <button
              key={code}
              type="button"
              aria-pressed={on}
              onClick={() => learn(code)}
              className={`min-h-11 rounded-[8px] border px-3.5 text-[15px] transition-colors ${
                on
                  ? "border-ink bg-ink text-canvas"
                  : "border-edge-soft text-ink-muted hover:bg-elevated hover:text-ink"
              }`}
            >
              {t("{learning} to {native}", { learning: t(name), native: t(nameOf(native)) })}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="flex min-w-[220px] flex-1 flex-col gap-1.5 text-[14px] text-ink-muted">
          {t("I'm learning")}
          <Dropdown
            ariaLabel={t("I'm learning")}
            value={chosen?.learning ?? ""}
            onChange={learn}
            options={[
              { value: "", label: t("Nothing right now") },
              ...optionsWith(chosen?.learning ?? ""),
            ]}
          />
        </div>
        <div className="flex min-w-[220px] flex-1 flex-col gap-1.5 text-[14px] text-ink-muted">
          {t("Translate to")}
          <Dropdown
            ariaLabel={t("Translate to")}
            value={native}
            disabled={!chosen}
            onChange={translateTo}
            options={optionsWith(native)}
          />
        </div>
      </div>
    </div>
  );
}
