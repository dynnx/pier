import { confirmAction } from "./confirm-action";
import { t } from "./i18n";

/** Simkl can only unwatch a film by dropping it from the library, on the computer and the phone. */
export function askMovieUnwatch(title: string): Promise<boolean> {
  return confirmAction({
    title: t("Unwatch this movie?"),
    message: t(
      'Simkl has no separate unwatched state. Unwatching "{title}" removes it from your Simkl library and watch history.',
      { title },
    ),
    confirmLabel: t("Unwatch everywhere"),
    destructive: true,
  });
}
