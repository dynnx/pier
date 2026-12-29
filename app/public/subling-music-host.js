/* Pier's side of Subling's lyrics page (public/subling-music), after /subling/host/prelude.js: the
 * page's own requests and its player go to the music player (src/lib/music/subling-page.ts). */
(function (g) {
  "use strict";
  const pier = g.parent !== g && g.parent.__sublingMusic;
  if (!pier || !g.__slHandlers) return;
  g.__SL_HOST = { name: "Subling", top: 0, framed: true, oneBar: false };
  g.__slHandlers.mpv = { postMessage: (message) => pier.page(message) };
  g.__slHandlers.spot = {
    postMessage: ({ op, data }) =>
      pier.ask(op, data || {}).then(
        (v) => ({ v }),
        (error) => ({ error: String((error && error.message) || error || "failed") }),
      ),
  };
})(globalThis);
