import { useEffect, useRef } from "react";
import { gridStep, languageOption, WELCOME_LANGUAGES } from "@/lib/first-run/welcome";
import { isRtl, type UiLanguage } from "@/lib/i18n";
import { pushBpBack } from "../../bp-back";
import type { BpDir } from "../../bp-focus-core";
import { setBpOnboardKeyHandler } from "../bp-onboard-key";
import { parkBpOnboardRing } from "../bp-onboard-ring";

const KEY = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown" };

/** Every language at once, over the picture. Back closes it. */
export function BpLanguageList({
  label,
  ui,
  picked,
  onPick,
  onClose,
}: {
  label: string;
  /** The language the page is in, which is the way it reads. */
  ui: UiLanguage;
  picked: UiLanguage;
  onPick: (code: UiLanguage) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const at = useRef(Math.max(0, WELCOME_LANGUAGES.indexOf(picked)));
  const close = useRef(onClose);
  close.current = onClose;

  // Not a layout effect: the page under the list gives the keys up in one like this.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const to = (dir?: BpDir) =>
      parkBpOnboardRing(el, el.children[at.current] as HTMLElement, { silent: !dir, dir });
    to();
    setBpOnboardKeyHandler((dir) => {
      const next = gridStep(at.current, KEY[dir], 4, isRtl(ui)) ?? at.current;
      if (next !== at.current) {
        at.current = next;
        to(dir);
      }
      return true;
    });
    return () => setBpOnboardKeyHandler(null);
  }, [ui]);

  useEffect(
    () =>
      pushBpBack(() => {
        close.current();
        return true;
      }),
    [],
  );

  return (
    <div ref={box} className="bpf-list" role="group" aria-label={label} data-bp-first-list="">
      {WELCOME_LANGUAGES.map((code) => {
        const { nativeLabel, label: english } = languageOption(code);
        return (
          <button
            key={code}
            type="button"
            data-bp-focusable
            lang={code}
            aria-current={code === picked || undefined}
            onClick={() => onPick(code)}
          >
            {nativeLabel}
            <small lang="en">{english}</small>
          </button>
        );
      })}
    </div>
  );
}
