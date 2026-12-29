import { useEffect, useMemo, useState } from "react";
import { PART_NAMES } from "@/components/setup-share/part-names";
import { useSetupGate } from "@/components/setup-share/setup-host";
import { SetupPicture } from "@/components/setup-share/setup-picture";
import { useCanGoBack, useSetupChanges } from "@/components/setup-share/use-setup";
import { loadInstalled } from "@/lib/addon-store";
import { copyText } from "@/lib/clipboard-text";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { DEFAULT } from "@/lib/settings/defaults";
import { takeSetup } from "@/lib/setup-share/apply";
import { openSetup } from "@/lib/setup-share/arrived";
import { loadSetupList, type ListedSetup } from "@/lib/setup-share/gallery";
import { ALL_PARTS, readSetup, SETUP_PARTS } from "@/lib/setup-share/read";
import { makeSetup } from "@/lib/setup-share/share";
import { SettingRow, ROW_ACTION, ROW_ACTION_PRIMARY } from "../kit";
import { ROW_DESC, Section, ToggleRow } from "../shared";

/** Longer than this, a browser on Windows may not hand the link over. */
const LONG_LINK = 2000;

export function ShareSetup() {
  const t = useT();
  const canGoBack = useCanGoBack();
  const { back } = useSetupChanges();
  const { pass, pin } = useSetupGate();
  return (
    <>
      <Mine />
      <Section title={t("Use someone's setup")} bare>
        <div className="harbor-settings-group">
          <Paste />
          {canGoBack && (
            <SettingRow
              label={t("Your setup from before")}
              desc={t("Puts back what you had before you used the last one.")}
            >
              <button type="button" className={ROW_ACTION} onClick={() => pass(back)}>
                {t("Go back")}
              </button>
            </SettingRow>
          )}
        </div>
        {pin}
      </Section>
      <Gallery />
    </>
  );
}

function Mine() {
  const t = useT();
  const { settings } = useSettings();
  const [parts, setParts] = useState(ALL_PARTS);
  const [said, setSaid] = useState<"copied" | "failed" | null>(null);
  const made = useMemo(() => makeSetup(settings, loadInstalled(), parts), [settings, parts]);
  // Drawn from the link itself, so it is what the other one gets.
  const shown = useMemo(() => {
    const got = readSetup(made.code);
    return got.ok ? takeSetup(DEFAULT, got.setup, ALL_PARTS, loadInstalled(), 0) : null;
  }, [made.code]);
  const none = SETUP_PARTS.every((part) => !parts[part]);
  useEffect(() => setSaid(null), [made.code]);
  useEffect(() => {
    if (said !== "copied") return;
    const id = window.setTimeout(() => setSaid(null), 2500);
    return () => window.clearTimeout(id);
  }, [said]);

  return (
    <Section title={t("Share your setup")} bare>
      <p className={`mb-4 max-w-[70ch] ${ROW_DESC}`}>
        {t(
          "Your look and your Home in one link. Keys, sign-ins, profiles and what you watch are never in it.",
        )}
      </p>
      <SetupPicture
        settings={{ ...DEFAULT, ...shown?.patch }}
        made={shown?.theme}
        className="mb-4 max-w-[860px] rounded-lg border border-edge-soft"
      />
      <div className="harbor-settings-group">
        {SETUP_PARTS.map((part) => (
          <ToggleRow
            key={part}
            label={t(PART_NAMES[part])}
            sub={
              part === "home" && made.left > 0
                ? t("Left out, because only you have them: {n}", { n: made.left })
                : undefined
            }
            value={parts[part]}
            onChange={(on) => setParts((held) => ({ ...held, [part]: on }))}
          />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          disabled={none}
          className={ROW_ACTION_PRIMARY}
          onClick={async () => setSaid((await copyText(made.link)) ? "copied" : "failed")}
        >
          {said === "copied" ? t("Link copied") : t("Copy link")}
        </button>
        <span role="status" className={ROW_DESC}>
          {said === "failed"
            ? t("The link couldn't be copied. Try again.")
            : made.link.length > LONG_LINK
              ? t("This link is long. If clicking it does nothing, paste it here instead.")
              : null}
        </span>
      </div>
    </Section>
  );
}

function Paste() {
  const t = useT();
  const [text, setText] = useState("");
  const [why, setWhy] = useState<"broken" | "newer" | null>(null);
  const show = () => {
    const got = readSetup(text);
    if (!got.ok) return setWhy(got.why);
    setText("");
    openSetup(text);
  };
  return (
    <SettingRow
      wide
      label={t("Use someone's setup")}
      desc={t("You see it first and choose what you take.")}
    >
      <form
        className="flex flex-wrap items-center gap-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) show();
        }}
      >
        <input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setWhy(null);
          }}
          aria-label={t("Link or code")}
          aria-invalid={why !== null}
          placeholder="harbor://setup/…"
          spellCheck={false}
          autoComplete="off"
          className="h-11 min-w-[220px] flex-1 rounded-[8px] border border-edge-soft bg-canvas px-4 text-[15px] text-ink outline-none placeholder:text-ink-subtle/60 focus:border-edge"
        />
        <button type="submit" disabled={!text.trim()} className={ROW_ACTION}>
          {t("Show it")}
        </button>
      </form>
      {why && (
        <p role="alert" className="mt-2.5 text-[14px] text-danger">
          {why === "newer"
            ? t("This setup was made with a newer Pier. Update Pier to open it.")
            : t("This isn't a whole setup link. Copy it again.")}
        </p>
      )}
    </SettingRow>
  );
}

/** Setups other people made. Not there at all until there is a public list. */
function Gallery() {
  const t = useT();
  const [list, setList] = useState<ListedSetup[]>([]);
  useEffect(() => {
    let gone = false;
    void loadSetupList().then((found) => {
      if (!gone) setList(found);
    });
    return () => {
      gone = true;
    };
  }, []);
  if (list.length === 0) return null;
  return (
    <Section title={t("From the community")} bare>
      <div className="grid grid-cols-1 gap-6 min-[1100px]:grid-cols-2">
        {list.map((one) => (
          <button
            key={one.code}
            type="button"
            onClick={() => openSetup(one.code)}
            className="flex min-w-0 flex-col gap-2.5 rounded-lg text-start"
          >
            <ListedPicture one={one} />
            <span className="truncate text-[16px] font-semibold text-ink">{one.title}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

function ListedPicture({ one }: { one: ListedSetup }) {
  const taken = useMemo(() => takeSetup(DEFAULT, one.setup, ALL_PARTS, loadInstalled(), 0), [one]);
  return (
    <SetupPicture
      settings={{ ...DEFAULT, ...taken.patch }}
      made={taken.theme}
      className="rounded-lg border border-edge-soft"
    />
  );
}
