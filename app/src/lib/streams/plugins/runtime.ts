import { PluginWorker } from "@/lib/manga/plugins/worker-host";
import { dwarn } from "@/lib/debug";
import { isOffline } from "@/lib/offline-mode";
import { runExtensionPlugin } from "./extension/run";
import { acquire, release } from "./gate";
import { requireAndroidExtensions } from "./native";
import { PRELUDE_VERSION } from "./provider-compat/prelude";
import { lateSource, settingsFingerprint, workerPluginFor } from "./source";
import { changeStreamPlugin, streamPluginById } from "./store";
import type {
  InstalledStreamPlugin,
  PluginCheckResult,
  PluginHealth,
  PluginLogLine,
  StreamPluginRequest,
  StreamPluginSettingsField,
} from "./types";

const IDLE_MS = 5 * 60_000;
const MAX_IDLE_WORKERS = 4;
/** A test asks for its next title right after the last, so its worker is soon of no use. */
const TRIAL_IDLE_MS = 30_000;
const LOG_MAX = 200;
const AUTO_PAUSE_FAILURES = 3;
const READY_TIMEOUT = 10_000;
const MAX_BYTES = 8 * 1024 * 1024;

type Slot = { worker: PluginWorker; key: string; lastUsed: number; requests: number; web: WebTally };
/** How a plugin's requests ended: how many were answered, and what the last failed one met. */
type WebTally = { answered: number; trouble: string | null };

const slots = new Map<string, Slot>();
/** The workers of tests. Apart, so that one that hangs or is stopped takes no real search with it. */
const trials = new Map<string, Slot>();
const bridgeCalls = new Map<string, number>();
const health = new Map<string, PluginHealth>();
const logs = new Map<string, PluginLogLine[]>();
const listeners = new Set<() => void>();
let sweepTimer: ReturnType<typeof setInterval> | null = null;

function notify(): void {
  for (const l of listeners) l();
}

export function subscribeStreamRuntime(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function pluginHealth(id: string): PluginHealth | null {
  return health.get(id) ?? null;
}

export function pluginLog(id: string): PluginLogLine[] {
  return logs.get(id) ?? [];
}

export function pushLog(id: string, level: string, text: string): void {
  const list = logs.get(id) ?? [];
  list.push({ at: Date.now(), level, text: text.slice(0, 600) });
  while (list.length > LOG_MAX) list.shift();
  logs.set(id, list);
  notify();
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

function learnHost(id: string, url: string): void {
  const host = hostOf(url);
  if (!host) return;
  const h = health.get(id) ?? emptyHealth();
  if (!h.seenHosts.includes(host)) {
    h.seenHosts = [...h.seenHosts, host].slice(-40);
    health.set(id, h);
  }
}

function emptyHealth(): PluginHealth {
  return {
    lastAt: null,
    lastMs: null,
    lastCount: null,
    lastError: null,
    lastSkip: null,
    lastTitle: null,
    seenHosts: [],
  };
}

function workerKey(plugin: InstalledStreamPlugin): string {
  return `${plugin.id}@${plugin.hash}@${PRELUDE_VERSION}@${settingsFingerprint(plugin)}`;
}

/** An address the app itself would not ask for. That says nothing about the site. */
const NEVER_ASKED =
  /^(?:scheme not allowed|blocked (?:private|tracker) host)|invalid url|as a url|construct 'url'/i;

/** A missing page is an answer: many sites say 404 for a title they don't have. */
function tally(web: WebTally, result: { answer: { status: number } } | { error: unknown }): void {
  if ("error" in result) {
    const text = errorText(result.error);
    if (!NEVER_ASKED.test(text)) web.trouble = `No connection: ${text}`;
  } else if (result.answer.status < 400 || result.answer.status === 404) web.answered += 1;
  else web.trouble = `HTTP ${result.answer.status}`;
}

function spawn(plugin: InstalledStreamPlugin, held: Map<string, Slot>): Slot {
  const web: WebTally = { answered: 0, trouble: null };
  const worker = new PluginWorker(workerPluginFor(plugin), {
    source: lateSource(plugin),
    onLog: (level, args) => pushLog(plugin.id, level, args.map((a) => String(a)).join(" ")),
    onHttpRequest: (url) => {
      learnHost(plugin.id, url);
      slot.requests += 1;
    },
    onHttpResult: (result) => tally(web, result),
    httpPolicy: { sameSiteHeaders: true, publicOnly: true, openHeaders: true, maxBytes: MAX_BYTES },
    readyTimeoutMs: READY_TIMEOUT,
    apart: held === trials,
  });
  const slot: Slot = { worker, key: workerKey(plugin), lastUsed: Date.now(), requests: 0, web };
  held.set(plugin.id, slot);
  startSweep();
  return slot;
}

function slotFor(plugin: InstalledStreamPlugin, held: Map<string, Slot>): Slot {
  const existing = held.get(plugin.id);
  if (existing && existing.key === workerKey(plugin)) {
    existing.lastUsed = Date.now();
    return existing;
  }
  drop(plugin.id, held);
  return spawn(plugin, held);
}

function drop(id: string, held: Map<string, Slot>): void {
  const slot = held.get(id);
  if (!slot) return;
  slot.worker.dispose();
  held.delete(id);
}

export function disposeStreamPlugin(id: string): void {
  drop(id, slots);
  drop(id, trials);
}

export function disposeAllStreamPlugins(): void {
  for (const held of [slots, trials]) for (const id of [...held.keys()]) drop(id, held);
}

function sweepIdle(held: Map<string, Slot>, idleMs: number): void {
  const now = Date.now();
  const idle: Array<[string, Slot]> = [];
  for (const [id, slot] of held) {
    if (slot.worker.pendingCalls() > 0) continue;
    if (now - slot.lastUsed > idleMs) drop(id, held);
    else idle.push([id, slot]);
  }
  idle.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  while (idle.length > MAX_IDLE_WORKERS) drop(idle.shift()![0], held);
}

function sweep(): void {
  sweepIdle(slots, IDLE_MS);
  sweepIdle(trials, TRIAL_IDLE_MS);
  if (slots.size + trials.size === 0 && sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}

function startSweep(): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(sweep, 60_000);
}

function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message.replace(/^plugin worker crashed: /, "");
  return String(e);
}

/** Whether a run of failures has stood the plugin down. A function of the count rather than a latch,
 * so a plugin that answers again comes back rather than staying down for good. */
function autoPausedAt(failures: number): boolean {
  return failures >= AUTO_PAUSE_FAILURES;
}

async function recordFailure(plugin: InstalledStreamPlugin, text: string): Promise<void> {
  if (!streamPluginById(plugin.id)) return;
  await changeStreamPlugin(plugin.id, (fresh) => {
    const failures = fresh.failures + 1;
    if (autoPausedAt(failures)) drop(plugin.id, slots);
    return {
      ...fresh,
      failures,
      autoPaused: autoPausedAt(failures),
      pausedAt: autoPausedAt(failures) ? Date.now() : undefined,
    };
  });
  pushLog(plugin.id, "error", text);
}

async function recordSuccess(plugin: InstalledStreamPlugin): Promise<void> {
  const fresh = streamPluginById(plugin.id);
  if (!fresh || (fresh.failures === 0 && !fresh.autoPaused)) return;
  // An answer lifts the pause as well as clearing the count. Kept, the pause outlived the plugin
  // being asked again -- and nothing asks a plugin that is paused, so it never came back.
  await changeStreamPlugin(plugin.id, (now) => ({ ...now, failures: 0, autoPaused: false }));
}

function requestCount(plugin: InstalledStreamPlugin, held = slots): number {
  if (plugin.format === "android-extension") return bridgeCalls.get(plugin.id) ?? 0;
  return held.get(plugin.id)?.requests ?? 0;
}

/** `tell` is for a reason the person can do something about, which the source list then shows. */
export function recordSkip(plugin: InstalledStreamPlugin, reason: string, tell = false): void {
  const h = health.get(plugin.id) ?? emptyHealth();
  h.lastSkip = reason;
  if (tell) {
    h.lastAt = Date.now();
    h.lastError = null;
  }
  health.set(plugin.id, h);
  pushLog(plugin.id, "warn", reason);
}

/**
 * A run that only looks at what a plugin finds. It has a worker of its own and no place in the line
 * of the real searches. Neither its failures nor its answers count for the plugin, and what the
 * source list says about the last real search stays as it was.
 */
export type PluginTrial = { outage?: (text: string) => void };

export async function runStreamPlugin(
  plugin: InstalledStreamPlugin,
  req: StreamPluginRequest,
  signal: AbortSignal,
  timeoutMs: number,
  trial?: PluginTrial,
): Promise<unknown> {
  // An installation choice is not a plugin failure; do not update health or auto-pause it.
  if (plugin.format === "android-extension") await requireAndroidExtensions();
  if (!trial) await acquire();
  const native = plugin.format === "android-extension";
  const held = trial ? trials : slots;
  let requestsBefore = requestCount(plugin, held);
  const started = performance.now();
  const h = (!trial && health.get(plugin.id)) || emptyHealth();
  const keepHealth = () => {
    if (!trial) health.set(plugin.id, h);
  };
  const offlineBefore = isOffline();
  let outage: string | null = null;
  try {
    let value: unknown;
    if (native) {
      value = await runExtensionPlugin(plugin, req, signal, timeoutMs, {
        log: (level, text) => pushLog(plugin.id, level, text),
        seen: (url) => learnHost(plugin.id, url),
        call: () => bridgeCalls.set(plugin.id, (bridgeCalls.get(plugin.id) ?? 0) + 1),
        outage: (text) => {
          outage = text;
        },
      });
    } else {
      const { worker, web } = slotFor(plugin, held);
      requestsBefore = requestCount(plugin, held);
      const answeredBefore = web.answered;
      web.trouble = null;
      value = await worker.call("streams", [req], timeoutMs, signal);
      // Many plugins swallow a refusal and hand back an empty list, which reads as "not there".
      if (web.answered === answeredBefore) outage = web.trouble;
    }
    const count = Array.isArray(value) ? value.length : 0;
    h.lastAt = Date.now();
    h.lastMs = Math.round(performance.now() - started);
    h.lastCount = count;
    h.lastError = null;
    // A named outage outlives the run that found it, because an empty answer with a reason is the
    // one case a user can act on and "0 streams" on its own reads as a broken plugin.
    h.lastSkip = count === 0 ? outage : null;
    h.lastTitle = req.title;
    keepHealth();
    if (trial && count === 0 && outage) trial.outage?.(outage);
    pushLog(
      plugin.id,
      "info",
      `${count} streams for ${req.title} in ${(h.lastMs / 1000).toFixed(1)}s, ${requestCount(plugin, held) - requestsBefore} requests`,
    );
    if (!trial) void recordSuccess(plugin);
    return value;
  } catch (e) {
    if (isAbort(e) || signal.aborted) throw e;
    const text = errorText(e);
    h.lastAt = Date.now();
    h.lastMs = Math.round(performance.now() - started);
    h.lastCount = null;
    h.lastError = text;
    h.lastTitle = req.title;
    keepHealth();
    dwarn(`[plugins] ${plugin.name} failed`, e);
    // A trial counts for nothing. Without a connection nothing can answer, and that is not the plugin's doing.
    if (trial || isOffline() || offlineBefore) pushLog(plugin.id, "warn", text);
    else void recordFailure(plugin, text);
    throw e;
  } finally {
    const s = held.get(plugin.id);
    if (s) s.lastUsed = Date.now();
    if (!trial) release();
    notify();
  }
}

export async function checkStreamPlugin(
  plugin: InstalledStreamPlugin,
  req: StreamPluginRequest,
  timeoutMs = 30_000,
): Promise<PluginCheckResult> {
  const ac = new AbortController();
  const requestsBefore = requestCount(plugin);
  const started = performance.now();
  try {
    const value = await runStreamPlugin(plugin, req, ac.signal, timeoutMs);
    return {
      count: Array.isArray(value) ? value.length : 0,
      ms: Math.round(performance.now() - started),
      requests: requestCount(plugin) - requestsBefore,
      error: null,
    };
  } catch (e) {
    return {
      count: 0,
      ms: Math.round(performance.now() - started),
      requests: requestCount(plugin) - requestsBefore,
      error: errorText(e),
    };
  }
}

function normalizeField(v: unknown): StreamPluginSettingsField | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const type = typeof o.type === "string" ? o.type : "";
  const label = typeof o.label === "string" ? o.label : "";
  const key = typeof o.key === "string" ? o.key : "";
  const description = typeof o.description === "string" ? o.description : undefined;
  if (type === "header" || type === "info") return label ? { type, label } : null;
  if (!key) return null;
  if (type === "text") {
    return {
      type,
      key,
      label: label || key,
      placeholder: typeof o.placeholder === "string" ? o.placeholder : undefined,
      description,
      isPassword: o.isPassword === true || o.secret === true,
      defaultValue: typeof o.defaultValue === "string" ? o.defaultValue : undefined,
    };
  }
  if (type === "select") {
    const options = Array.isArray(o.options)
      ? o.options
          .map((opt) => {
            if (!opt || typeof opt !== "object") return null;
            const r = opt as Record<string, unknown>;
            const value = r.value == null ? "" : String(r.value);
            const text = typeof r.label === "string" ? r.label : value;
            return value ? { label: text, value } : null;
          })
          .filter((x): x is { label: string; value: string } => !!x)
      : [];
    if (!options.length) return null;
    return {
      type,
      key,
      label: label || key,
      options,
      defaultValue: o.defaultValue == null ? undefined : String(o.defaultValue),
      description,
    };
  }
  if (type === "toggle" || type === "boolean" || type === "checkbox") {
    return {
      type: "toggle",
      key,
      label: label || key,
      defaultValue: o.defaultValue === true,
      description,
    };
  }
  return null;
}

export async function streamPluginSettingsFields(
  plugin: InstalledStreamPlugin,
): Promise<StreamPluginSettingsField[]> {
  const worker = new PluginWorker(workerPluginFor(plugin), {
    source: lateSource(plugin),
    readyTimeoutMs: READY_TIMEOUT,
    denyHttp: true,
    onLog: (level, args) => pushLog(plugin.id, level, args.map((a) => String(a)).join(" ")),
  });
  try {
    const meta = await worker.meta();
    if (!(meta.methods ?? []).includes("settings")) return [];
    const raw = await worker.call("settings", [], 10_000);
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { fields?: unknown }).fields)
        ? (raw as { fields: unknown[] }).fields
        : [];
    return list.map(normalizeField).filter((f): f is StreamPluginSettingsField => !!f);
  } finally {
    worker.dispose();
  }
}
