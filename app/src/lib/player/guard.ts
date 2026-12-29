import { invoke } from "@tauri-apps/api/core";
import { joinedAddress } from "@/lib/video-sites/streams";
import { splitJoined } from "./exo-video";

export type GuardedMedia = { url: string; headers?: Record<string, string> };

/** What a player opens for a video. mpv sends the headers it has to every address it ends up at, and
 *  follows a site into the home without asking. So a video from outside gets an address of the app's
 *  relay, which keeps the headers at the site they are for and looks at each redirect. */
export async function guardMedia(
  url: string,
  headers?: Record<string, string>,
): Promise<GuardedMedia> {
  const joined = splitJoined(url);
  if (joined) {
    const video = await guardMedia(joined.video, headers);
    const sound = await guardMedia(joined.sound, headers);
    // One set of headers goes to both, so they stay while one of the two needs them.
    const bare = [video, sound].every((one) => Object.keys(one.headers ?? {}).length === 0);
    return { url: joinedAddress(video.url, sound.url), headers: bare ? {} : headers };
  }
  if (!/^https?:/i.test(url)) return { url, headers };
  return await invoke<GuardedMedia>("playback_guard", { url, headers: headers ?? {} });
}

/** The same for a subtitle beside the video at `film`: it gets the video's headers only on the
 *  video's own site. A file on this computer stays as it is. */
export async function guardSubtitle(url: string, film: GuardedMedia | null): Promise<string> {
  if (!film || !/^https?:/i.test(url)) return url;
  const headers = film.headers ?? {};
  const guarded = await invoke<GuardedMedia>("playback_guard", { url, headers, film: film.url });
  return guarded.url;
}
