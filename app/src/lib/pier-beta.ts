/**
 * Pier Beta is the big next version as an app of its own beside the normal Pier on the same PC.
 * src-tauri/src/beta.rs says so before any page code runs; everywhere else this is false.
 */
export const IS_PIER_BETA =
  typeof window !== "undefined" &&
  (window as Window & { __PIER_BETA__?: boolean }).__PIER_BETA__ === true;

export const APP_NAME = IS_PIER_BETA ? "Pier Beta" : "Pier";

/** Where Pier Beta serves phones and browsers, and streams (web_port in beta.rs, LAN_FALLBACK_PORTS). */
export const BETA_WEB_PORT = 11472;
export const BETA_STREAM_PORT = 11480;

/** Also true for the page a phone or browser opened from Pier Beta. */
export const FROM_PIER_BETA =
  IS_PIER_BETA ||
  (typeof window !== "undefined" && window.location?.port === String(BETA_WEB_PORT));
