/** Pauses the built-in retro player and waits until it has written the exact place, or could not. */
export function keepRetroPlace(
  player: Pick<Window, "postMessage"> | null | undefined,
  origin: string,
  id: string,
): Promise<void> {
  if (!player) return Promise.resolve();
  return new Promise((done) => {
    const answer = (event: MessageEvent) => {
      if (event.source !== player || event.origin !== origin) return;
      if (event.data?.channel !== "harbor-retro" || event.data.id !== id) return;
      if (event.data.type !== "kept" && event.data.type !== "save-error") return;
      window.removeEventListener("message", answer);
      done();
    };
    window.addEventListener("message", answer);
    player.postMessage({ channel: "harbor-retro", id, type: "pause" }, origin);
  });
}
