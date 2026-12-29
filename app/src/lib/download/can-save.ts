import { harborServer, serverCan } from "@/lib/server/info";
import { isPierWeb } from "@/lib/web/flag";

/** False where a film has nowhere to go: Pier in a browser, and a Pier Server that keeps no files.
 * Download buttons are left out there, because every one of them would only end in an error. */
export function canSaveVideos(): boolean {
  if (isPierWeb()) return false;
  return harborServer() == null || serverCan("saved");
}
