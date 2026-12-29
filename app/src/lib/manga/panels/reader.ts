import type { PagePanels } from "./find";
import type { PanelAnswer, PanelRequest } from "./worker";

/** Longer than this and the page is read whole. */
export const PANEL_TIMEOUT_MS = 6000;
const IDLE_MS = 60_000;
const KEPT = 600;

type Job = {
  key: string;
  /** Set once the picture is there. */
  blob?: Blob;
  now: boolean;
  done: Array<(page: PagePanels | null) => void>;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Looks at pages one at a time, the one on screen first, and remembers what it found. Pictures
 * that are slow to come wait outside the line. A page that could not be read is not remembered,
 * so it is tried again when it is there.
 */
export class PanelReader {
  private worker: Worker | null = null;
  private found = new Map<string, PagePanels>();
  private jobs: Job[] = [];
  private running: Job | null = null;
  private nextId = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly start: () => Worker,
    private readonly timeout = PANEL_TIMEOUT_MS,
  ) {}

  known(key: string): PagePanels | undefined {
    return this.found.get(key);
  }

  find(key: string, read: () => Promise<Blob | null>, now: boolean): Promise<PagePanels | null> {
    const held = this.found.get(key);
    if (held) return Promise.resolve(held);
    return new Promise((done) => {
      const waiting = this.jobs.find((job) => job.key === key);
      if (waiting) {
        waiting.done.push(done);
        if (now && !waiting.now) {
          waiting.now = true;
          this.patience(waiting);
        }
        return;
      }
      const job: Job = { key, now, done: [done] };
      this.jobs.push(job);
      this.patience(job);
      read().then(
        (blob) => {
          if (!this.jobs.includes(job)) return;
          if (!blob) return this.end(job, null);
          job.blob = blob;
          this.pump();
        },
        () => this.end(job, null),
      );
    });
  }

  /** Pages nobody waits for any more, as when another chapter is opened. */
  forgetQueue(): void {
    for (const job of [...this.jobs]) if (job !== this.running) this.end(job, null);
  }

  private patience(job: Job): void {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => {
      if (this.running === job) this.stop();
      this.end(job, null);
    }, this.timeout);
  }

  private end(job: Job, page: PagePanels | null): void {
    if (!this.jobs.includes(job)) return;
    clearTimeout(job.timer);
    this.jobs = this.jobs.filter((one) => one !== job);
    if (this.running === job) this.running = null;
    if (page) {
      this.found.set(job.key, page);
      if (this.found.size > KEPT) this.found.delete(this.found.keys().next().value!);
    }
    for (const done of job.done) done(page);
    this.pump();
  }

  private pump(): void {
    if (this.running) return;
    clearTimeout(this.idle);
    const ready = this.jobs.filter((job) => job.blob);
    const job = ready.filter((one) => one.now).at(-1) ?? ready[0];
    if (!job?.blob) {
      if (!this.jobs.length) this.idle = setTimeout(() => this.stop(), IDLE_MS);
      return;
    }
    this.running = job;
    try {
      const id = ++this.nextId;
      const worker = (this.worker ??= this.start());
      worker.onmessage = ({ data }: MessageEvent<PanelAnswer>) => {
        if (data.id === id) this.end(job, data.page);
      };
      worker.onerror = () => {
        this.stop();
        this.end(job, null);
      };
      worker.postMessage({ id, blob: job.blob } satisfies PanelRequest);
    } catch {
      this.end(job, null);
    }
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

export const panelReader = new PanelReader(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);
