/** Asks public/subling/host/words-worker.js, which splits text into words as Subling does. */
type Answer = { id: number; result?: unknown; error?: string };
type Ask = { resolve: (value: never) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let next = 1;
let rest: ReturnType<typeof setTimeout> | undefined;
const asks = new Map<number, Ask>();
/** Splitting Chinese or Japanese holds a big dictionary in memory: not longer than it is needed. */
const REST_MS = 60_000;

function stop(error: Error): void {
  clearTimeout(rest);
  worker?.terminate();
  worker = null;
  for (const ask of asks.values()) ask.reject(error);
  asks.clear();
}

function start(): Worker {
  if (worker) return worker;
  const started = new Worker("/subling/host/words-worker.js");
  started.onmessage = ({ data }: MessageEvent<Answer>) => {
    const ask = asks.get(data.id);
    asks.delete(data.id);
    if (data.error !== undefined) ask?.reject(new Error(data.error));
    else ask?.resolve(data.result as never);
    clearTimeout(rest);
    if (!asks.size) rest = setTimeout(() => stop(new Error("Resting")), REST_MS);
  };
  started.onerror = (event) => stop(new Error(event.message || "The words could not be split."));
  worker = started;
  return started;
}

export function askWords<T>(question: { op: string; lang: string } & Record<string, unknown>) {
  return new Promise<T>((resolve, reject) => {
    const id = next++;
    asks.set(id, { resolve: resolve as Ask["resolve"], reject });
    clearTimeout(rest);
    try {
      start().postMessage({ ...question, id });
    } catch (error) {
      asks.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export const wordsOfTexts = (texts: string[], lang: string) =>
  askWords<[key: string, spelling: string][][]>({ op: "words", lang, texts });
