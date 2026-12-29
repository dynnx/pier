/* Runs in Pier Beta before the page, once after the first start copied the normal Pier's storage
   (beta_import.rs has the same rules for the files). Whatever stops it, the next start does it again. */
// eslint-disable-next-line no-unused-vars -- beta.rs calls it
function firstStart(store) {
  const DONE = "harbor.beta.first-start.v1";
  if (store.getItem(DONE)) return;
  // Links to phones and TVs, sign-ins that give out a new key each time they are used, and the
  // automatic downloads stay with the normal Pier.
  const left = [
    "harbor.tvlink.id",
    "harbor.tvlink.port",
    "harbor.tvlink.on",
    "harbor.tvlink.devices.v1",
    // Without this name the page starts its list for paired devices again, which is safe.
    "harbor.tvlink.storage.v1",
    "harbor.theme-session",
    "harbor.nuvio.sync_client_id",
    // With the same name in one room, each app would put the other one out.
    "harbor.together.clientId",
    "harbor.listen-together.clientId",
    "harbor.theme-client-id",
    "harbor.auto-download.v1",
    // The same files: deleting one here, also by itself after watching, would take it from there.
    "harbor.downloads.v1",
    "harbor.trakt.session.v1",
    "harbor.mal.session.v1",
  ];
  // The last three are folders each app empties by itself.
  const settingsLeft = [
    "traktAccessToken",
    "traktRefreshToken",
    "traktExpiresAt",
    "streamCacheDir",
    "playbackCacheDir",
    "playerDiskCacheDir",
  ];
  const isLeft = (key) => left.some((name) => key === name || key.startsWith(`${name}.`));
  const change = (key, edit) => {
    try {
      const value = JSON.parse(store.getItem(key));
      if (value && typeof value === "object") store.setItem(key, JSON.stringify(edit(value)));
    } catch {
      // Not a list of ours, so there is nothing in it to change.
    }
  };
  const keys = Array.from({ length: store.length }, (_, at) => store.key(at));
  const folder = /([\\/]|%5C|%2F)io\.github\.dynnx\.harborplus(?=[\\/"]|%5C|%2F|$)/gi;
  // First, so that a full storage cannot stop it and has room for the rest.
  for (const key of keys) if (isLeft(key)) store.removeItem(key);
  for (const key of keys) {
    const value = store.getItem(key);
    if (value === null) continue;
    const ours = value.replace(folder, "$1io.github.dynnx.harborplus.beta");
    try {
      if (ours !== value) store.setItem(key, ours);
    } catch {
      // Too full: a picture or font of this one may be missing.
    }
    if (key === "harbor.settings" || key.startsWith("harbor.settings.")) {
      change(key, (settings) => {
        for (const name of settingsLeft) delete settings[name];
        return settings;
      });
    }
  }
  for (const key of ["harbor.nuvio.state.v1", "harbor.nuvio.state"]) {
    if (store.getItem(key)) change(key, (state) => ({ ...state, session: null }));
  }
  // This copy is another device for the people list, and says so when it signs in.
  change("harbor.github.roster.v1", (book) => ({ ...book, me: "" }));
  store.setItem(DONE, "1");
}
