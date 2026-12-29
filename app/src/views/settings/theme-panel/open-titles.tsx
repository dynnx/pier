import { useRef, type ReactNode } from "react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { useT } from "@/lib/i18n";
import { useSettings, type Settings } from "@/lib/settings";
import { useSettingsPreviewArt, type PreviewArt } from "@/lib/settings-preview-art";
import { useMediaQuery } from "@/lib/use-media-query";
import { Check } from "../icons";
import { SettingGroup, SettingRow } from "../kit";
import { Section, stripArrowKeys } from "../shared";

type Way = Settings["openTitlesAs"];

const WAYS: { id: Way; label: string; Picture: (props: { art: PreviewArt }) => ReactNode }[] = [
  { id: "popout", label: "Pop-out", Picture: PopOutPicture },
  { id: "page", label: "Full screen", Picture: FullScreenPicture },
];

/** "Open titles as". Only the Studio look has both ways, and a child's profile has its own page. */
export function OpenTitlesSection() {
  const t = useT();
  const { settings, update } = useSettings();
  const art = useSettingsPreviewArt();
  const studio = useIsStudio();
  // Beside the text while there is room for it, under it otherwise.
  const under = useMediaQuery("(max-width: 1439px)");
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  if (!studio) return null;
  const choose = (openTitlesAs: Way) => update({ openTitlesAs, openTitlesSaid: openTitlesAs });
  return (
    <Section title={t("Titles")}>
      <SettingGroup>
        <SettingRow
          wide={under}
          label={t("Open titles as")}
          desc={t("Pop-out floats over the page you came from. Full screen fills the Pier window.")}
        >
          <div
            role="radiogroup"
            aria-label={t("Open titles as")}
            onKeyDown={stripArrowKeys(buttons, (i) => choose(WAYS[i].id))}
            className={`flex gap-[18px] py-1 ${under ? "flex-wrap" : ""}`}
          >
            {WAYS.map(({ id, label, Picture }, i) => {
              const chosen = settings.openTitlesAs === id;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    buttons.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  data-open-titles={id}
                  onClick={() => choose(id)}
                  className={`group w-[262px] max-w-full text-start text-[15px] font-medium transition-colors ${
                    chosen ? "text-ink" : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`relative mb-2.5 block aspect-[262/164] overflow-hidden rounded-[8px] bg-canvas ring-offset-canvas transition-opacity ${
                      chosen
                        ? "ring-2 ring-ink ring-offset-2"
                        : "opacity-75 ring-1 ring-edge group-hover:opacity-100"
                    }`}
                  >
                    <Picture art={art} />
                  </span>
                  <span className="flex items-center gap-[7px]">
                    {t(label)}
                    {chosen && <Check size={16} strokeWidth={2} />}
                  </span>
                </button>
              );
            })}
          </div>
        </SettingRow>
      </SettingGroup>
    </Section>
  );
}

function Shot({ src, className }: { src: string; className: string }) {
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      className={`absolute object-cover ${className}`}
    />
  );
}

/** Lines standing in for words. */
function Words({ className }: { className: string }) {
  return (
    <span className={`absolute flex flex-col gap-[4px] ${className}`}>
      <span className="h-[6px] w-[58px] rounded-full bg-ink" />
      <span className="h-[2.5px] w-[44px] rounded-full bg-ink/45" />
      <span className="mt-[2px] h-[8px] w-[26px] rounded-full bg-ink" />
    </span>
  );
}

function PopOutPicture({ art }: { art: PreviewArt }) {
  return (
    <>
      {/* The page it came from: the menu, a banner and a row of posters, all dimmed. */}
      <span className="absolute inset-0 opacity-30">
        <span className="absolute inset-y-0 start-0 w-[15%] bg-elevated" />
        <span className="absolute start-[4%] top-[12%] flex flex-col gap-[7px]">
          {[0, 1, 2, 3, 4, 5].map((line) => (
            <span key={line} className="h-[3px] w-[18px] rounded-full bg-ink/60" />
          ))}
        </span>
        <Shot src={art.stills[1]} className="end-0 top-0 h-[58%] w-[85%]" />
        <span className="absolute bottom-[6%] start-[18%] flex gap-[5px]">
          {art.posters.slice(0, 7).map((src, i) => (
            <img
              key={i}
              src={src}
              alt=""
              className="h-[52px] w-[35px] rounded-[2px] object-cover"
            />
          ))}
        </span>
      </span>
      <span className="absolute inset-x-[19%] end-[4%] top-[5%] bottom-[5%] overflow-hidden rounded-[5px] bg-surface shadow-[0_8px_24px_rgb(0_0_0/.6)] ring-1 ring-ink/15">
        <Shot
          src={art.stills[0]}
          className="inset-x-0 top-0 h-[54%] w-full [mask-image:linear-gradient(#000_35%,transparent)]"
        />
        <Shot
          src={art.posters[0]}
          className="start-[7%] top-[18%] h-[48px] w-[32px] rounded-[2px]"
        />
        <Words className="start-[28%] top-[24%]" />
        <span className="absolute inset-x-[7%] bottom-0 top-[60%] flex flex-col gap-[5px]">
          {[2, 3, 4, 5].map((i) => (
            <span key={i} className="flex items-center gap-[6px]">
              <img
                src={art.stills[i]}
                alt=""
                className="h-[15px] w-[27px] rounded-[2px] object-cover"
              />
              <span className="h-[2.5px] w-[46px] rounded-full bg-ink/45" />
            </span>
          ))}
        </span>
      </span>
    </>
  );
}

function FullScreenPicture({ art }: { art: PreviewArt }) {
  return (
    <>
      <Shot src={art.stills[0]} className="inset-0 h-full w-full" />
      <span className="absolute inset-0 bg-[linear-gradient(0deg,var(--color-canvas)_4%,transparent_75%)]" />
      <Words className="bottom-[36%] start-[4%]" />
      <span className="absolute bottom-[7%] start-[4%] flex gap-[5px]">
        {[1, 2, 3, 4, 5, 1].map((i, at) => (
          <img
            key={at}
            src={art.stills[i]}
            alt=""
            className="h-[32px] w-[56px] shrink-0 rounded-[3px] object-cover ring-1 ring-ink/15"
          />
        ))}
      </span>
    </>
  );
}
