import { Check } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import anilistLogo from "@/assets/anilist.png";
import malLogo from "@/assets/mal.png";
import simklLogo from "@/assets/simkl.png";
import stremioWordmark from "@/assets/stremio-wordmark.png";
import traktLogo from "@/assets/trakt.png";
import type { NavItemId } from "@/chrome/nav-items";
import { AnilistConnectModal } from "@/components/anilist/anilist-connect-modal";
import { MalConnectModal } from "@/components/mal/mal-connect-modal";
import { StremioStep } from "@/components/onboarding/stremio-step";
import { SimklDeviceModal } from "@/components/simkl/simkl-device-modal";
import { TraktDeviceModal } from "@/components/trakt/trakt-device-modal";
import { installFromUrl } from "@/lib/addon-store";
import { useAnilist } from "@/lib/anilist/provider";
import { useAuth } from "@/lib/auth";
import { grantChild } from "@/lib/cloud/children";
import { signInWords, useCloudState, useGitHubSignIn } from "@/lib/cloud/use-github-account";
import { confirmAction } from "@/lib/confirm-action";
import { useInstallFeatures } from "@/lib/features/install";
import type { SetupExtras } from "@/lib/first-run/progress";
import { useT } from "@/lib/i18n";
import type { PlaylistFormValue } from "@/lib/iptv/playlist-entry";
import { readPlaylists, usePlaylists } from "@/lib/iptv/playlists-store";
import { noteNewKid } from "@/lib/kid-pin-tip";
import { confirmLeaveStremio } from "@/lib/leave-stremio";
import { loadErrorText } from "@/lib/load-error";
import { useMal } from "@/lib/mal/provider";
import { isNuvioProviderActive } from "@/lib/nuvio/nuvio-client";
import { hasPin } from "@/lib/pin-needed";
import { DEFAULT_KID, nextProfileColor, useProfiles } from "@/lib/profiles";
import { getSecondaryPrivileges } from "@/lib/profiles/privileges";
import { useSettings } from "@/lib/settings";
import { useSimkl } from "@/lib/simkl/provider";
import { useTrakt } from "@/lib/trakt/provider";
import { openUrl } from "@/lib/window";
import { usePlaylistMutations } from "@/views/live/hooks/use-playlist-mutations";
import { isTauri } from "@/views/settings/player-panel/internals";
import { Pick, Switch } from "./pick";

// Loaded when they open: setup is part of every start, and these bring much along.
const AddonInstallModal = lazy(() =>
  import("@/views/addons/install-modal").then((m) => ({ default: m.AddonInstallModal })),
);
const AddLinkDialog = lazy(() =>
  import("@/views/addons/studio/add-link").then((m) => ({ default: m.AddLinkDialog })),
);
const LiveSuggestions = lazy(() =>
  import("@/views/live/live-suggestions").then((m) => ({ default: m.LiveSuggestions })),
);
const MangaImportDialog = lazy(() =>
  import("@/views/manga/manga-import-dialog").then((m) => ({ default: m.MangaImportDialog })),
);

const AGES = [3, 5, 7, 9, 12];
const KID_FACE = "/kids/avatars/kid-1.webp";
type SourceId = "stremio" | "trakt" | "simkl" | "anilist" | "mal";

const SOURCES: { id: SourceId; name: string; logo: string; hint: string }[] = [
  { id: "stremio", name: "Stremio", logo: stremioWordmark, hint: "Your library and your add-ons." },
  { id: "trakt", name: "Trakt", logo: traktLogo, hint: "What you watched, and your lists." },
  { id: "simkl", name: "Simkl", logo: simklLogo, hint: "What you watched, and your lists." },
  { id: "anilist", name: "AniList", logo: anilistLogo, hint: "Your anime and manga lists." },
  { id: "mal", name: "MyAnimeList", logo: malLogo, hint: "Your anime and manga lists." },
];

/** The five places history can come from: which are connected, and how to leave them. */
function useSources() {
  const { user, signOut } = useAuth();
  const trakt = useTrakt();
  const simkl = useSimkl();
  const anilist = useAnilist();
  const mal = useMal();
  const on: Record<SourceId, boolean> = {
    stremio: !!user,
    trakt: trakt.isConnected,
    simkl: simkl.isConnected,
    anilist: anilist.isConnected,
    mal: mal.isConnected,
  };
  const leave = (id: SourceId) => {
    if (id === "stremio") void confirmLeaveStremio().then((yes) => yes && signOut());
    if (id === "trakt") trakt.disconnect();
    if (id === "simkl") simkl.disconnect();
    if (id === "anilist") anilist.disconnect();
    if (id === "mal") mal.disconnect();
  };
  return { on, leave };
}

export function useConnectedNames(): string[] {
  const { on } = useSources();
  return SOURCES.filter((s) => on[s.id]).map((s) => s.name);
}

/** What was added here and is still there. */
export function useAdded(extras: SetupExtras) {
  const list = usePlaylists().find((p) => p.id === extras.live);
  const kid = useProfiles().profiles.find((p) => p.id === extras.kid && p.kid);
  return { list, kid };
}

const GitHubMark = () => (
  <svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

const State = ({ on, busy }: { on: boolean; busy?: boolean }) => {
  const t = useT();
  if (busy) return <span className="su-spin" role="img" aria-label={t("Connecting")} />;
  return on ? <Check size={15} strokeWidth={2.6} /> : null;
};

type Asks = SourceId | "live" | "list" | "manga" | "kid" | "install";
/** The control each of them was opened from. */
const FROM = (asks: Asks) =>
  asks === "install"
    ? "[data-extra='list']"
    : SOURCES.some((s) => s.id === asks)
      ? `[data-first-run-source='${asks}']`
      : `[data-extra='${asks}']`;

/**
 * The last question: accounts, and a few things Pier can take along. Each uses the sign-in or the
 * dialog the rest of Pier uses. `onWanted`: a page it fills belongs in the menu.
 */
export function useThings({
  extras,
  setExtras,
  onWanted,
}: {
  extras: SetupExtras;
  setExtras: Dispatch<SetStateAction<SetupExtras>>;
  onWanted: (page: NavItemId) => void;
}): {
  /** The line under the title, when there is something to say. */
  hint: string;
  body: ReactNode;
  /** Everything that opens over setup. */
  over: ReactNode;
  /** One of setup's own dialogs is open. */
  open: boolean;
} {
  const t = useT();
  const { settings, update } = useSettings();
  const { user } = useCloudState();
  const { step, start, cancel } = useGitHubSignIn();
  const { on, leave } = useSources();
  const { list, kid } = useAdded(extras);
  const { profiles, activeProfile, sessionUnlockedIds, createProfile, deleteProfile } = useProfiles();
  const { manga } = useInstallFeatures();
  const { addPlaylist, removePlaylist } = usePlaylistMutations({
    activeId: null,
    setActiveId: () => {},
    refresh: () => {},
  });
  const [asks, setAsks] = useState<Asks | null>(null);
  const [url, setUrl] = useState("");
  const [hint, setHint] = useState("");
  const [problem, setProblem] = useState("");
  const close = () => setAsks(null);

  // Whoever comes back from one of them stands where they opened it.
  const last = useRef<Asks | null>(null);
  useEffect(() => {
    if (asks) last.current = asks;
    else if (last.current) {
      document.querySelector<HTMLElement>(`[data-first-run-body] ${FROM(last.current)}`)?.focus();
      last.current = null;
    }
  }, [asks]);

  const about = (text: string) => ({ peek: (over: boolean) => setHint(over ? text : "") });
  const busy = step.kind === "starting" || step.kind === "code";
  const failed = step.kind === "failed" && step.why !== "stopped" ? t(signInWords[step.why]) : "";
  const mayAddKid =
    !isNuvioProviderActive() &&
    !activeProfile?.kid &&
    (!!activeProfile?.isPrimary || getSecondaryPrivileges(settings, false).canAddProfiles);

  const addList = (entry: PlaylistFormValue) => {
    // A full store has said so itself, and then nothing was added.
    if (!addPlaylist(entry)) return;
    const live = readPlaylists().at(-1)?.id;
    setExtras((x) => ({ ...x, live, free: true }));
    onWanted("live");
    close();
  };
  const addKid = (age: number) => {
    const made = createProfile({
      name: t("Kids"),
      avatar: KID_FACE,
      color: nextProfileColor(profiles),
      kid: { ...DEFAULT_KID, age },
    });
    noteNewKid();
    // Said by whoever is here with their PIN, so their other devices need not ask again.
    if (activeProfile && hasPin(activeProfile) && sessionUnlockedIds.has(activeProfile.id))
      grantChild(made.id, activeProfile.id);
    setExtras((x) => ({ ...x, kid: made.id }));
    close();
  };
  const removeKid = async () => {
    // It may have been used since, and a switch says nothing about that.
    const sure = await confirmAction({
      title: t("Delete this profile?"),
      message: kid?.name ?? "",
      confirmLabel: t("Delete profile"),
      destructive: true,
    });
    if (!sure) return;
    // Only the one made here, and never the one in use.
    if (kid && kid.id !== activeProfile?.id && profiles.length > 1) deleteProfile(kid.id);
    setExtras((x) => ({ ...x, kid: undefined }));
  };
  const listIn = () => {
    setExtras((x) => ({ ...x, list: true }));
    close();
  };

  const body = (
    <div className="su-stack">
      <div className="su-line su-accounts">
        <Pick
          first
          on={!!user}
          data-first-run-github=""
          {...about(user ? user.login : t("Keeps Pier the same on all your devices."))}
          onClick={(e) => {
            // The second click of a double click is no change of mind.
            if (e.detail > 1) return;
            // Signing out is in Settings, with what it means for the other devices.
            if (user) return;
            if (busy) cancel();
            else void start();
          }}
        >
          <GitHubMark />
          GitHub
          <State on={!!user} busy={busy} />
        </Pick>
        {SOURCES.map((s) => (
          <Pick
            key={s.id}
            on={on[s.id]}
            data-first-run-source={s.id}
            {...about(t(s.hint))}
            onClick={() => (on[s.id] ? leave(s.id) : setAsks(s.id))}
          >
            <span className="su-mark" data-kind={s.id} style={{ backgroundImage: `url(${s.logo})` }} />
            {s.name}
            <State on={on[s.id]} />
          </Pick>
        ))}
      </div>
      {step.kind === "code" ? (
        <div className="su-line su-extras" role="status">
          <span className="su-ask">{t("firstRun.sync.enterCode")}</span>
          <b data-github-code="" dir="ltr" className="su-code">{step.code}</b>
          <button type="button" className="su-go" onClick={() => void openUrl(step.page)}>
            {t("firstRun.sync.openGitHub")}
          </button>
          <button type="button" className="su-quiet" onClick={cancel}>{t("Cancel")}</button>
        </div>
      ) : asks === "kid" ? (
        <div
          className="su-line su-extras"
          role="group"
          aria-label={t("How old are they?")}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            e.preventDefault();
            close();
          }}
        >
          <span className="su-ask">{t("How old are they?")}</span>
          {AGES.map((age) => (
            <button
              key={age}
              type="button"
              className="su-age"
              data-age={age}
              autoFocus={age === DEFAULT_KID.age}
              onClick={() => addKid(age)}
            >
              {age}
            </button>
          ))}
          <button type="button" className="su-quiet" onClick={close}>{t("Cancel")}</button>
        </div>
      ) : (
        <div className="su-line su-extras">
          {isTauri && (
            <Switch
              on={settings.discordRichPresence}
              data-discord=""
              {...about(t("Friends on Discord see what you watch."))}
              onClick={() => update({ discordRichPresence: !settings.discordRichPresence })}
            >
              {t("Discord activity")}
            </Switch>
          )}
          <Switch
            on={!!list}
            data-extra="live"
            {...about(t("Free channels. Your own playlist goes in later."))}
            onClick={() => {
              if (!list) return setAsks("live");
              removePlaylist(list.id);
              setExtras((x) => ({ ...x, live: undefined }));
            }}
          >
            {t("Free Live TV")}
          </Switch>
          <Switch
            on={!!extras.list}
            data-extra="list"
            {...about(t("Add-ons you already have, from their link."))}
            onClick={() => {
              setProblem("");
              setAsks("list");
            }}
          >
            {t("My add-ons")}
          </Switch>
          {manga && (
            <Switch
              on={!!extras.manga}
              data-extra="manga"
              {...about(t("From Mihon and seven other manga apps."))}
              onClick={() => setAsks("manga")}
            >
              {t("My manga")}
            </Switch>
          )}
          {(mayAddKid || kid) && (
            <Switch
              on={!!kid}
              data-extra="kid"
              {...about(t("Only shows what fits their age."))}
              onClick={() => (kid ? void removeKid() : setAsks("kid"))}
            >
              {t("Kids profile")}
            </Switch>
          )}
        </div>
      )}
    </div>
  );

  const own = asks === "stremio" || asks === "live";
  const over = (
    <Suspense>
      {asks === "stremio" && (
        <Small label="Stremio" onClose={close}>
          <StremioStep />
        </Small>
      )}
      {asks === "live" && (
        <Small label={t("Free channel lists")} title onClose={close}>
          <Suspense>
            <LiveSuggestions bare onAdd={addList} />
          </Suspense>
        </Small>
      )}
      {asks === "trakt" && <TraktDeviceModal onClose={close} />}
      {asks === "simkl" && <SimklDeviceModal onClose={close} />}
      {asks === "anilist" && <AnilistConnectModal onClose={close} />}
      {asks === "mal" && <MalConnectModal onClose={close} />}
      {asks === "list" && (
        <AddLinkDialog
          onClose={close}
          onStremio={(link) => {
            setUrl(link);
            setAsks("install");
          }}
          onAdded={listIn}
          onList={listIn}
        />
      )}
      {asks === "install" && (
        <AddonInstallModal
          mode={{ kind: "install", url }}
          onClose={close}
          onInstall={async (link, opts) => {
            try {
              const { replaced, addon } = await installFromUrl(link, opts);
              setProblem("");
              setExtras((x) => ({ ...x, list: true }));
              return { replaced, addon };
            } catch (e) {
              setProblem(loadErrorText(e, t("Install failed.")));
              return null;
            }
          }}
        />
      )}
      {asks === "manga" && (
        <MangaImportDialog
          onClose={close}
          onImported={() => {
            setExtras((x) => ({ ...x, manga: true }));
            onWanted("manga");
          }}
        />
      )}
    </Suspense>
  );
  return { hint: problem || failed || hint, body, over, open: own };
}

/** A small dialog of setup's own. */
function Small({
  label,
  title,
  onClose,
  children,
}: {
  label: string;
  title?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = box.current;
    if (el && !el.contains(document.activeElement))
      el.querySelector<HTMLElement>("input, button:not([disabled])")?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="su-over" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-setup-dialog=""
        className="su-dialog text-ink"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          e.preventDefault();
          onClose();
        }}
      >
        {title && <h2>{label}</h2>}
        {children}
        <button type="button" data-dialog-done="" data-tv-modal-close="" className="su-go" onClick={onClose}>
          {t("Done")}
        </button>
      </div>
    </div>
  );
}
