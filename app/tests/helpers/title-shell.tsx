import { registerHooks } from "node:module";
import type { Frame } from "../../src/lib/view.tsx";

// Import this before anything of the app. The page's own stack stands in for the whole app, the
// icons come in through Vite, and a recording needs the recorder.
const at = (path: string) => new URL(`../../src/${path}`, import.meta.url).href;
const SOURCES: Record<string, string> = {
  [at("lib/view.tsx")]: `export const useView = () => ({
    stackKinds: globalThis.__stack.kinds, setNavStack() {}, canGoBack: true,
    goBack: () => globalThis.__stack.went.push("back"), setView: (to) => globalThis.__stack.went.push(to),
    openMeta: (meta) => globalThis.__stack.went.push(meta.id) });
  export const useViewActions = useView, usePlayerNavigation = useView, useScrollMemory = () => {};`,
  [at("views/settings/set-icon.tsx")]:
    "export const SetIcon = () => null; export const setIconComponent = () => SetIcon;",
  [at("chrome/recording-pill.tsx")]: "export const RecordingPill = () => null;",
};
/** The pages under each other, and where a press has gone. */
export const stack = { kinds: ["home", "meta"] as Frame["kind"][], went: [] as string[] };
Reflect.set(globalThis, "__stack", stack);
registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
  load: (url, context, next) =>
    SOURCES[url]
      ? { format: "module", shortCircuit: true, source: SOURCES[url] }
      : next(url, context),
});
