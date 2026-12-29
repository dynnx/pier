import { useEffect, useRef, useState } from "react";
import { copyText } from "@/lib/clipboard-text";
import { confirmAction } from "@/lib/confirm-action";
import type { SaveGithub } from "@/lib/games/save-engine";
import { saveGithubLines, saveWhen } from "@/lib/games/save-view";
import { useT, useUiLanguage } from "@/lib/i18n";
import { openUrl } from "@/lib/window";
import type { useSaveOverview } from "@/hooks/use-save-overview";
import { ROW_ACTION, SettingRow } from "./kit";

const open = (url?: string) => {
  if (url?.startsWith("https://github.com/")) openUrl(url);
};

/** GitHub among the places backups are kept: off until the person says yes and types the code. */
export function GameSaveGithub({
  github,
  saves,
  child,
}: {
  github: SaveGithub;
  saves: ReturnType<typeof useSaveOverview>;
  child: boolean;
}) {
  const t = useT(),
    language = useUiLanguage(),
    row = useRef<HTMLSpanElement>(null),
    pressed = useRef(false),
    [copied, setCopied] = useState("");
  const { state } = github,
    approving = state === "approving",
    off = state === "off";
  // The pressed button goes away with its state; the keyboard stays in this row.
  useEffect(() => {
    if (!pressed.current || saves.busy) return;
    if (!document.activeElement || document.activeElement === document.body)
      row.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [state, saves.busy]);
  if (child && (off || approving)) return null;
  const connect = async () => {
    if (
      !(await confirmAction({
        title: t("games.saves.github.connectTitle"),
        message: t("games.saves.github.connectNote"),
        confirmLabel: t("Connect"),
      }))
    )
      return;
    pressed.current = true;
    await saves.connectGithub();
  };
  const stop = async () => {
    if (
      !(await confirmAction({
        title: t("games.saves.github.stopTitle"),
        message: t("games.saves.github.stopNote"),
        confirmLabel: t("games.saves.stop"),
      }))
    )
      return;
    pressed.current = true;
    await saves.disconnectGithub();
  };
  const action = (label: string, run: () => void) => (
    <button className={ROW_ACTION} disabled={!!saves.busy} onClick={run}>
      {label}
    </button>
  );
  const lines = saveGithubLines(github).map((line) => t(line.key, line.vars));
  const seen =
    state === "away" &&
    github.lastSeenAt &&
    t("games.saves.lastSeen", { when: saveWhen(github.lastSeenAt, language) });
  return (
    <SettingRow
      label={github.login ? `GitHub · ${github.login}` : "GitHub"}
      desc={
        <>
          <span role="status" className="block">
            {approving ? (
              <>
                {t("games.saves.github.enterCode", {
                  when: new Intl.DateTimeFormat(language, {
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(github.expiresAt),
                })}
                <strong className="gsaves-code" dir="ltr">
                  {github.code}
                </strong>
              </>
            ) : (
              [...lines, seen].filter(Boolean).map((line) => (
                <span key={line as string} className="block">
                  {line}
                </span>
              ))
            )}
          </span>
          {!child && approving && (
            <button
              className="gsaves-link"
              onClick={() => {
                const code = github.code ?? "";
                void copyText(code).then((ok) => ok && setCopied(code));
              }}
            >
              {t(copied && copied === github.code ? "Copied" : "Copy code")}
            </button>
          )}
          {!child && !approving && github.url && (
            <button className="gsaves-link" onClick={() => open(github.url)}>
              {t("games.saves.github.open")}
            </button>
          )}
          {saves.failed === "github" && saves.error && (
            <span className="block text-danger" role="alert">
              {t(saves.error)}
            </span>
          )}
        </>
      }
    >
      {!child && (
        <span ref={row} className="flex flex-wrap justify-end gap-2">
          {approving ? (
            <>
              {action(t("games.saves.github.open"), () => open(github.page))}
              {action(t("common.cancel"), () => {
                pressed.current = true;
                void saves.disconnectGithub();
              })}
            </>
          ) : off ? (
            action(t("Connect"), () => void connect())
          ) : (
            <>
              {state === "signIn" && action(t("games.saves.github.again"), () => void connect())}
              {["away", "notOurs", "problem"].includes(state) &&
                action(t("Try again"), () => void saves.retryPlaces())}
              {action(t("games.saves.stop"), () => void stop())}
            </>
          )}
        </span>
      )}
    </SettingRow>
  );
}
