import { useEffect, useRef } from "react";
import { useContinueWatching } from "@/lib/continue-watching";
import { kidWord } from "@/lib/kids-rating";
import { useSettings } from "@/lib/settings";
import { Night } from "@/lib/swipe/night";
import { currentNight, setNight } from "@/lib/swipe/night-store";
import { closeSwipe } from "@/lib/swipe/swipe-store";
import type { SwipeAllowed } from "@/lib/swipe/titles";
import type { SwipeCard } from "@/lib/swipe/deck";
import { carried, carry } from "@/lib/together/carry";
import { useTogether } from "@/lib/together/provider";
import { useView } from "@/lib/view";

/** Runs movie night for the Watch Together room, if there is one. */
export function useNightRoom(on: boolean, allowed: SwipeAllowed): void {
  const together = useTogether();
  const { snapshot, clientId, sendDraw, onIncomingDraw, incomingInvite } = together;
  const { settings } = useSettings();
  const { openPicker } = useView();
  const recents = useContinueWatching(undefined, 60);

  const start = (card: SwipeCard) => {
    const seen = recents.find((r) => r.id === card.id);
    const episode =
      card.type === "series"
        ? { season: seen?.season ?? 1, episode: seen?.episode ?? 1 }
        : undefined;
    currentNight()?.finish();
    closeSwipe();
    // Opening it as the host is what brings the others along, and only if it wasn't just shown.
    together.clearInvite();
    if (snapshot.hostClientId !== clientId) together.claimHost(true);
    openPicker(
      {
        id: card.id,
        type: card.type,
        name: card.name,
        poster: card.poster,
        releaseInfo: card.year,
      },
      episode,
      { autoPlay: true },
    );
  };
  const latest = useRef({ start, key: settings.tmdbKey, room: snapshot, allowed });
  latest.current = { start, key: settings.tmdbKey, room: snapshot, allowed };

  useEffect(() => {
    if (!on || !clientId) return;
    const night = new Night({
      me: clientId,
      send: (body) => sendDraw("night", "end", carry("night", body)),
      start: (card) => latest.current.start(card),
      tooOld: async (cards, age) => {
        const { key } = latest.current;
        if (!key) return new Set();
        const words = await Promise.all(cards.map((card) => kidWord(key, card, age)));
        return new Set(cards.filter((_, i) => words[i].word === "old").map((card) => card.id));
      },
    });
    const { room } = latest.current;
    night.allow(latest.current.allowed);
    night.setRoom(room.room, room.state === "joined", room.participants, room.hostClientId);
    setNight(night);
    const off = onIncomingDraw((e) => {
      const got = carried(e.path);
      if (got?.kind === "night") night.receive(e.from, got.body);
    });
    return () => {
      off();
      night.leave();
      night.stop();
      setNight(null);
    };
  }, [on, clientId, sendDraw, onIncomingDraw]);

  useEffect(() => {
    currentNight()?.setRoom(
      snapshot.room,
      snapshot.state === "joined",
      snapshot.participants,
      snapshot.hostClientId,
    );
  }, [snapshot]);

  // Somebody opened a title for the room: its own invite takes over from here.
  const invited = incomingInvite?.invite.mediaId;
  useEffect(() => {
    const night = currentNight();
    if (!invited || !night?.view().game?.cards.some((card) => card.id === invited)) return;
    if (night.view().playing) closeSwipe();
    night.finish();
  }, [invited]);

  // What a profile may open can change while the titles are on the screen.
  const { movies, shows, anime } = allowed;
  useEffect(() => {
    currentNight()?.allow({ movies, shows, anime });
  }, [movies, shows, anime]);
}
