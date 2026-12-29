import { useSaveOverview } from "@/hooks/use-save-overview";
import { useSaveProfile } from "@/hooks/use-save-profile";
import { useT } from "@/lib/i18n";
import { saveQuestions, saveStateLine } from "@/lib/games/save-view";
import "./game-save-backups.css";

/** One line on a game's page, only while its saves need an answer. */
export function GameSaveNotice({
  gameId,
  active,
  open,
}: {
  gameId: string;
  active: boolean;
  open: () => void;
}) {
  const t = useT(),
    profile = useSaveProfile(),
    { overview } = useSaveOverview(profile, active, false);
  const game = overview?.games.filter((one) => one.gameId === gameId) ?? [];
  const [question] = saveQuestions(game, profile.child);
  if (!question) return null;
  const line = saveStateLine(question);
  return (
    <p className="gsaves-notice" role="status">
      <span>{t(line.key, line.vars)}</span>
      <button className="gsaves-link" onClick={open}>
        {t("games.backups.title")}
      </button>
    </p>
  );
}
