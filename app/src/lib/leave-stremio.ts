import { activeProfileId, stremioProfileId } from "@/lib/active-profile-id";
import { confirmDialog } from "@/lib/dialog";
import { t } from "@/lib/i18n";

const sharesSignIn = (): boolean =>
  activeProfileId() !== "default" && stremioProfileId() !== activeProfileId();

/** Who shares a sign-in sees the other one's watchlist, and leaves it there. */
const lost = (): string =>
  sharesSignIn()
    ? t(
        "This profile goes back to its own watchlist. The one it shares now stays with the other profile. Places and watched marks of this profile that are only on this device are removed.",
      )
    : t(
        "Titles that are only on this device stay on your watchlist. Places and watched marks that are only on this device are removed.",
      );

export const confirmLeaveStremio = (): Promise<boolean> =>
  confirmDialog(`${t("Sign out of Stremio?")}\n\n${lost()}`);

export const confirmOtherStremio = (): Promise<boolean> =>
  confirmDialog(`${t("Change to the other Stremio account?")}\n\n${lost()}`);
