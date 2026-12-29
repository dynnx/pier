import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
type Asked = { id: number };

/** The real words-worker.js and Subling's own files, without a second thread. */
export class HereWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  static started = 0;
  private self: { onmessage?: (event: { data: unknown }) => void } & Record<string, unknown>;
  constructor(address: string) {
    HereWorker.started++;
    const box: Record<string, unknown> = { console, setTimeout, clearTimeout, Intl };
    const context = vm.createContext(box);
    box.self = context;
    const run = (path: string) => vm.runInContext(readFileSync(path, "utf8"), context, path);
    const folder = `${PUBLIC}subling/host/`;
    box.importScripts = (...files: string[]) => files.forEach((file) => run(folder + file));
    box.postMessage = (data: unknown) =>
      queueMicrotask(() => this.onmessage?.({ data: structuredClone(data) }));
    run(PUBLIC + address.slice(1));
    this.self = context as never;
  }
  postMessage(data: Asked) {
    queueMicrotask(() => this.self.onmessage?.({ data }));
  }
  terminate() {}
}
export const useWorkerHere = () =>
  Object.assign(globalThis, { Worker: HereWorker as unknown as typeof Worker });
