import { useState } from "react";
import { useSettings } from "@/lib/settings";
import {
  movePlaysFrom,
  playsFromOrder,
  PLAYS_FROM_NAME,
  PLAYS_FROM_NEEDS,
  switchPlaysFrom,
  type PlaysFrom,
} from "@/lib/source-kinds-setting";
import { useBpT } from "../bp-i18n";
import { BpsDialog, BpsMenuItem, BpsSettingsGroup, BpsSettingsRow } from "../studio";
import { BpArrangeList } from "./bp-arrange-list";
import { BpHomePane } from "./bp-home-pane";

const START = "sources:start";

/** Settings, Playback, Where titles play from: the same saved choices as on the computer. */
export function BpSourcesPane({ onBack }: { onBack: () => void }) {
  const t = useBpT();
  const { settings, update } = useSettings();
  const [picking, setPicking] = useState(false);
  const [refused, setRefused] = useState(false);
  const { order, off } = playsFromOrder(settings);
  const shown = settings.animeSourceSwitch;
  const starts = ["all" as const, ...order.filter((k) => !off.includes(k))];
  const name = (kind: PlaysFrom | "all") => (kind === "all" ? t("All") : t(PLAYS_FROM_NAME[kind]));
  return (
    <>
      <BpHomePane
        title={t("Where titles play from")}
        subtitle={t("When the first one has nothing, the next one is tried.")}
        onBack={onBack}
      >
        <BpsSettingsGroup>
          <BpsSettingsRow
            title={t("Choose the source on the page")}
            on={shown}
            restoreKey="sources:shown"
            onSelect={() => update({ animeSourceSwitch: !shown })}
          />
        </BpsSettingsGroup>
        {shown && (
          <>
            <BpsSettingsGroup>
              <BpArrangeList
                list="plays-from"
                items={order.map((kind) => ({
                  key: kind,
                  title: t(PLAYS_FROM_NAME[kind]),
                  value: off.includes(kind) ? t("Off") : t("On"),
                }))}
                onPress={(key) => {
                  const kind = key as PlaysFrom;
                  const patch = switchPlaysFrom(settings, kind, off.includes(kind));
                  setRefused(patch === null);
                  if (patch) update(patch);
                }}
                onMove={(key, by) => update(movePlaysFrom(settings, key as PlaysFrom, by))}
              />
              {refused && (
                <p
                  role="status"
                  className="px-[clamp(14px,1.3vw,24px)] py-[8px] text-[clamp(14px,2vh,21px)] text-ink-muted"
                >
                  {t("One source has to stay on.")}
                </p>
              )}
            </BpsSettingsGroup>
            <ul className="flex flex-col gap-[6px] px-[clamp(14px,1.3vw,24px)] text-[clamp(14px,2vh,21px)] text-ink-muted">
              {order.map((kind) => (
                <li key={kind}>
                  {t(PLAYS_FROM_NAME[kind])}: {t(PLAYS_FROM_NEEDS[kind])}
                </li>
              ))}
            </ul>
            <BpsSettingsGroup>
              <BpsSettingsRow
                title={t("Start with")}
                value={name(settings.animeSourceStart)}
                restoreKey={START}
                onSelect={() => setPicking(true)}
              />
              <BpsSettingsRow
                title={t("Sub and Dub")}
                description={t(
                  "Next to the source: Sub or Dub for anime, a language for series and films.",
                )}
                on={settings.animeAudioSwitch}
                restoreKey="sources:audio"
                onSelect={() => update({ animeAudioSwitch: !settings.animeAudioSwitch })}
              />
            </BpsSettingsGroup>
          </>
        )}
      </BpHomePane>
      {picking && (
        <BpsDialog title={t("Start with")} onClose={() => setPicking(false)}>
          {starts.map((kind) => (
            <BpsMenuItem
              key={kind}
              label={name(kind)}
              picked={settings.animeSourceStart === kind}
              autofocus={settings.animeSourceStart === kind}
              onSelect={() => {
                update({ animeSourceStart: kind });
                setPicking(false);
              }}
            />
          ))}
        </BpsDialog>
      )}
    </>
  );
}
