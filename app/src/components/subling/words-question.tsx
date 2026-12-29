import { useT } from "@/lib/i18n";
import { answerWords, useWordsQuestion } from "@/lib/subling/account";
import { useSublingShown } from "@/lib/subling/use-shown";
import { useView } from "@/lib/view";
import { ModalButton, ROW_DESC, SettingsModal } from "@/views/settings/kit";

/** Words of another account are here: do they go to the one that signed in? Closing keeps them out. */
export function SublingWordsQuestion() {
  const t = useT();
  const question = useWordsQuestion();
  const { player } = useView();
  const shown = useSublingShown();
  if (!question || player || !shown) return null;
  const { of, pier } = question;
  return (
    <SettingsModal
      open
      width={520}
      title={t("Add the Subling words on this device to your account?")}
      onClose={() => void answerWords(false)}
      actions={
        <>
          <ModalButton ghost onClick={() => void answerWords(true)}>
            {t("Add them")}
          </ModalButton>
          <ModalButton onClick={() => void answerWords(false)}>{t("Keep them out")}</ModalButton>
        </>
      }
    >
      <p className={ROW_DESC}>
        {of
          ? t(
              "They are from {name}. If you keep them out, they stay here for {name}, and {pier} gets a separate list.",
              { name: of, pier },
            )
          : t(
              "They may be someone else's. If you keep them out, they stay on this device, and {pier} gets a separate list.",
              { pier },
            )}
      </p>
    </SettingsModal>
  );
}
