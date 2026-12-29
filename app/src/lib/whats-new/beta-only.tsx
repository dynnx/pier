import { lazy, Suspense, type ComponentType } from "react";
import { IS_PIER_BETA } from "@/lib/pier-beta";
import { noDotForNewcomers } from "./seen";

/*
 * "What's new" is only in Pier Beta, and this is the one place that says so. Menus, Settings and
 * App take it from here: in the normal Pier each of these is nothing, and no part of it is loaded.
 */
const here = <P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> => {
  if (!IS_PIER_BETA) return () => null;
  const Part = lazy(() => load().then((part) => ({ default: part as ComponentType<object> })));
  return (props) => (
    <Suspense fallback={null}>
      <Part {...props} />
    </Suspense>
  );
};

export const WhatsNewButton = here(() =>
  import("@/components/whats-new").then((m) => m.WhatsNewButton),
);
export const WhatsNewSection = here(() =>
  import("@/views/settings/whats-new-section").then((m) => m.WhatsNewSection),
);
export const WhatsNewView = here<{ active: boolean }>(() =>
  import("@/views/whats-new").then((m) => m.WhatsNewView),
);

/** Its page leads Home where there is none. */
export const openable = <V extends string>(view: V): V | "home" =>
  view === "whats-new" && !IS_PIER_BETA ? "home" : view;

/** What only the beta's Settings search finds. */
export const inBeta = <T,>(items: T[]): T[] => (IS_PIER_BETA ? items : []);

// Before the settings are saved for the first time.
if (IS_PIER_BETA) noDotForNewcomers();
