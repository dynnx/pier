import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { keepRestored, releaseRoster } from "../src/lib/restored-roster.ts";
import { PROFILES_KEY } from "../src/lib/settings/profile-store.ts";

const kept = new Map<string, string>();
/** As in a browser, the methods are those of `Storage`. */
class Storage {
  getItem = (key: string) => kept.get(key) ?? null;
  key = (i: number) => [...kept.keys()][i] ?? null;
  get length() {
    return kept.size;
  }
  setItem(key: string, value: string) {
    kept.set(key, String(value));
  }
  removeItem(key: string) {
    kept.delete(key);
  }
}
Object.assign(globalThis, { Storage, localStorage: new Storage(), window: globalThis });
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} });
Object.assign(globalThis, { dispatchEvent: () => true });

const WHO = "p_a_1";
localStorage.setItem(
  PROFILES_KEY,
  JSON.stringify({ activeId: WHO, profiles: [{ id: WHO, name: "Dana", isPrimary: true }] }),
);

/** What happens while a renewal is under way. */
let meanwhile = () => {};
let renewals = 0;
(globalThis as any).fetch = async (url: unknown, init: RequestInit = {}) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const headers = new Headers(init.headers);
  const renews = /refresh/.test(String(url) + String(init.body)) || headers.has("x-refresh-token");
  if (!renews) return json({}, headers.get("authorization") === "Bearer access-1" ? 401 : 200);
  renewals += 1;
  meanwhile();
  return json({
    access_token: "access-2",
    refresh_token: "refresh-2",
    created_at: Math.floor(Date.now() / 1000),
    expires_in: 7200,
    token: "access-2",
    refresh: "refresh-2",
    user: { id: "one", accessToken: "access-2", refreshToken: "refresh-2" },
  });
};

const trakt = await import("../src/lib/trakt/session.ts");
const { traktRequest } = await import("../src/lib/trakt/client.ts");
const mal = await import("../src/lib/mal/session.ts");
const { refreshAccessToken } = await import("../src/lib/mal/auth.ts");
const nuvio = await import("../src/lib/nuvio/nuvio-client.ts");
const theme = await import("../src/lib/theme-auth.ts");
const own = await import("../src/lib/own-servers/store.ts");
const { makeAudiobookshelfClient } = await import("../src/lib/own-servers/audiobookshelf.ts");

const server = { id: "own-abs", baseUrl: "http://192.168.1.9:13378" } as any;
type Service = {
  signIn(user: string, n: number): void;
  renew(): Promise<unknown>;
  /** As after a new start. */
  stored(): string | null | undefined;
};
const services: Record<string, Service> = {
  Trakt: {
    signIn: (username, n) =>
      trakt.setSession({
        accessToken: `access-${n}`,
        refreshToken: `refresh-${n}`,
        createdAt: 1,
        expiresIn: 1,
        username,
      }),
    renew: () => traktRequest("/sync/last_activities"),
    stored: () => (trakt.resetForProfile(), trakt.getSession()?.refreshToken),
  },
  MyAnimeList: {
    signIn: (userName, n) =>
      mal.setSession({
        accessToken: `access-${n}`,
        refreshToken: `refresh-${n}`,
        createdAt: 1,
        expiresAt: 1,
        userName,
        clientId: "app",
      }),
    renew: refreshAccessToken,
    stored: () => (mal.resetForProfile(), mal.getSession()?.refreshToken),
  },
  Nuvio: {
    signIn: (id, n) =>
      nuvio.saveNuvioState({
        ...nuvio.loadNuvioState(),
        session: {
          access_token: `access-${n}`,
          refresh_token: `refresh-${n}`,
          expires_at: 1,
          token_type: "bearer",
          user: { id },
        } as any,
      }),
    renew: nuvio.refreshNuvioSession,
    stored: () => nuvio.loadNuvioState().session?.refresh_token,
  },
  community: {
    signIn: (id, n) =>
      theme.applyAuthResult({
        token: `access-${n}`,
        refresh: `refresh-${n}`,
        user: { id, username: id },
      }),
    renew: () => theme.refreshToken(),
    stored: () => (theme.reloadSession(true), theme.refreshTokenValue()),
  },
  Audiobookshelf: {
    signIn: (_, n) =>
      own.saveOwnServerSecret(
        server.id,
        JSON.stringify({ access: `access-${n}`, refresh: `refresh-${n}` }),
      ),
    renew: () =>
      makeAudiobookshelfClient(server)
        .libraries()
        .catch(() => {}),
    stored: () => own.readTokenPair(own.ownServerSecret(server.id))?.refresh,
  },
};

afterEach(() => {
  releaseRoster();
  meanwhile = () => {};
  renewals = 0;
});

// BUG 740: such a token works once, so without the new one the person is signed out after the start.
for (const [name, { signIn, renew, stored }] of Object.entries(services)) {
  test(`${name}: a sign-in renewed after a restore is kept`, async () => {
    signIn("one", 1);
    keepRestored();
    await renew();
    assert.equal(renewals, 1);
    assert.equal(stored(), "refresh-2");
  });

  test(`${name}: a renewed sign-in doesn't come over the one a restore brought`, async () => {
    signIn("two", 9);
    const restored = [...kept];
    signIn("one", 1);
    meanwhile = () => {
      for (const [key, value] of restored) localStorage.setItem(key, value);
      keepRestored();
    };
    await renew();
    assert.equal(renewals, 1);
    assert.equal(stored(), "refresh-9");
  });
}
