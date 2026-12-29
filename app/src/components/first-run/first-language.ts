import { useEffect, useRef, useState } from "react";
import { startLanguage } from "@/lib/first-run/welcome";
import { getUiLanguage, setUiLanguage, useUiLanguage, type UiLanguage } from "@/lib/i18n";
import { ensureUiLocale } from "@/lib/i18n/load-locale";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";

/**
 * Pier's language on the first page: the computer's own until somebody chooses. A choice counts at
 * once, so an app closed here opens in the same language. `ready` when its texts are there.
 */
export function useFirstLanguage() {
  const { settings, update } = useSettings();
  const { languagePicked, markLanguagePicked } = useOnboarding();
  const ui = useUiLanguage();
  const [first] = useState(() =>
    startLanguage({
      saved: getUiLanguage(),
      picked: languagePicked,
      system: typeof navigator === "undefined" ? undefined : navigator.language,
    }),
  );
  const [ready, setReady] = useState(false);
  // What was asked for last; the page follows as soon as that language's texts are there.
  const want = useRef(first);
  const saved = useRef(settings.uiLanguage);
  saved.current = settings.uiLanguage;
  const speak = (code: UiLanguage) => {
    want.current = code;
    const say = () => {
      if (want.current !== code) return;
      setUiLanguage(code);
      if (saved.current !== code) update({ uiLanguage: code });
      setReady(true);
    };
    void ensureUiLocale(code).then(say, say);
  };
  useEffect(() => {
    speak(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return {
    code: ui,
    ready,
    pick: (code: UiLanguage) => {
      markLanguagePicked();
      speak(code);
    },
    keep: markLanguagePicked,
  };
}
