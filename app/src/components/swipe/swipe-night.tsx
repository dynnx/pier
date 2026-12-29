import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { SwipeCard } from "@/lib/swipe/deck";
import type { Night, NightView } from "@/lib/swipe/night";
import { SWIPE_ART, SWIPE_QUIET, SWIPE_TITLE, SwipeCards, SwipeMatch } from "./swipe-cards";

/** Movie night on this person's own screen. */
export function SwipeNight({
  night,
  view,
  onAgain,
}: {
  night: Night;
  view: NightView;
  onAgain: () => void;
}) {
  const t = useT();
  const { card, match, players, starting } = view;
  const again = (
    <button type="button" onClick={onAgain} className={`${SWIPE_QUIET} shrink-0`}>
      {t("Choose again")}
    </button>
  );
  const who = view.online
    ? players.length > 1
      ? players.map((one) => one.name).join(", ")
      : t("Waiting for someone to join")
    : t("Not connected. Your answers count once you are back.");

  if (match)
    return (
      <SwipeMatch
        card={match}
        title={t(players.length > 2 ? "You all said yes" : "You both said yes")}
        busy={starting}
        off={view.shut && t("Your profile can’t open this title.")}
        onPlay={() => night.play(match.id)}
      >
        {again}
      </SwipeMatch>
    );
  if (view.closest)
    return (
      <Closest cards={view.closest} busy={starting} onPlay={(one) => night.play(one.id)}>
        {again}
      </Closest>
    );
  if (!card)
    return (
      <div className="my-auto flex flex-col items-center gap-3 text-center" role="status">
        <h2 className={`${SWIPE_TITLE} text-[32px]`}>
          {t(players.length > 1 ? "Waiting for the others" : "Waiting for someone to join")}
        </h2>
        <p className="line-clamp-2 max-w-[460px] text-[14.5px] text-ink-muted">
          {players.length > 1 || !view.online ? who : null}
        </p>
        <button
          type="button"
          onClick={() => night.undo()}
          disabled={!view.canUndo}
          className={`${SWIPE_QUIET} mt-3 disabled:invisible`}
        >
          {t("Undo")}
        </button>
      </div>
    );
  return (
    <SwipeCards card={card} next={view.next} keys onAnswer={(id, like) => night.answer(id, like)}>
      <div className="flex w-full max-w-[360px] shrink-0 flex-col items-center">
        <p role="status" className="max-w-full truncate text-[14px] text-ink-muted">
          {who}
        </p>
        <div className="relative flex h-9 w-full items-center justify-center text-[13px] text-ink-subtle">
          <span>{t("{n} of {total}", { n: view.at, total: view.total })}</span>
          <button
            type="button"
            disabled={!view.canUndo}
            onClick={() => night.undo()}
            className={`${SWIPE_QUIET} absolute inset-y-0 end-0 disabled:invisible`}
          >
            {t("Undo")}
          </button>
        </div>
      </div>
    </SwipeCards>
  );
}

/** Nobody agreed: up to three titles that came nearest, each of them ready to play. */
export function Closest({
  cards,
  busy,
  onPlay,
  children,
}: {
  cards: readonly SwipeCard[];
  busy?: boolean;
  onPlay: (card: SwipeCard) => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="my-auto flex w-full max-w-[760px] flex-col items-center gap-8 text-center">
      <div role="status">
        <h2 className={`${SWIPE_TITLE} text-[32px]`}>{t("No match this time")}</h2>
        {cards.length > 0 && (
          <p className="mt-1.5 text-[14.5px] text-ink-muted">{t("These came closest.")}</p>
        )}
      </div>
      {cards.length > 0 && (
        <ul className="flex w-full justify-center gap-6">
          {cards.map((card) => (
            <li key={card.id} className="min-w-0 max-w-[220px] flex-1">
              <button
                type="button"
                disabled={busy}
                aria-label={`${t("Play")}: ${card.name}`}
                onClick={() => onPlay(card)}
                className="group block w-full rounded-[6px] text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 focus-visible:ring-offset-4 focus-visible:ring-offset-canvas disabled:opacity-45"
              >
                <span className={`relative block aspect-[2/3] w-full bg-elevated ${SWIPE_ART}`}>
                  <img
                    src={card.poster}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                </span>
                <span className="mt-3 block truncate text-[15px] text-ink">{card.name}</span>
                <span className="mt-1 block text-[13.5px] text-ink-muted transition-colors group-hover:text-ink">
                  {t("Play")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
