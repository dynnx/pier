import { createPortal } from "react-dom";
import { answerWords, useWordsQuestion } from "@/lib/subling/account";
import { useTvUpdate } from "@/lib/tv-update/store";
import { useView } from "@/lib/view";
import { useBpT } from "../bp-i18n";
import { BpsButton, BpsDialog } from "../studio";

/** The television's copy of the desktop's SublingWordsQuestion. Back keeps the words out. */
export function BpWordsQuestion() {
  const t = useBpT();
  const question = useWordsQuestion();
  const { player, topKind } = useView();
  const updatePrompt = useTvUpdate().prompt;
  const root = document.querySelector<HTMLElement>("[data-bp-root]");
  const playing = !!player || topKind === "live" || topKind === "vod";
  if (!question || playing || updatePrompt || !root) return null;
  const { of, pier } = question;
  return createPortal(
    <BpsDialog
      width="640px"
      title={t("Add the Subling words on this device to your account?")}
      description={
        of
          ? t(
              "They are from {name}. If you keep them out, they stay here for {name}, and {pier} gets a separate list.",
              { name: of, pier },
            )
          : t(
              "They may be someone else's. If you keep them out, they stay on this device, and {pier} gets a separate list.",
              { pier },
            )
      }
      onClose={() => void answerWords(false)}
      actions={
        <>
          <BpsButton tone="primary" onSelect={() => void answerWords(false)}>
            {t("Keep them out")}
          </BpsButton>
          <BpsButton onSelect={() => void answerWords(true)}>{t("Add them")}</BpsButton>
        </>
      }
    />,
    root,
  );
}
