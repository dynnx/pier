import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { addFreeLibrary } from "@/lib/ebook/free-libraries";
import { pluginKinds } from "@/lib/plugins";
import type { BrowseItem } from "@/lib/addons-store/browse";
import { start, useAdding } from "./actions";
import { errorOf, type Thing } from "./things";

async function add(item: BrowseItem): Promise<void> {
  if (item.from === "free") {
    if (!addFreeLibrary(item.library)) throw new Error("storage");
    return;
  }
  const adapter = pluginKinds().find((one) => one.kind === item.kind);
  if (!adapter) throw new Error("unavailable");
  // It may have waited its turn: a list taken away meanwhile must not come back with it.
  if (!adapter.repos().some((repo) => repo.url === item.list.url)) throw new Error("unavailable");
  await adapter.install(item.list.url, item.entryId);
}

type Look = "add" | "error" | "busy" | "done" | "up" | "open" | "added";

/** Add, a ring while it works, a check when it is there, and then what can be done with it. */
export function GetButton({
  thing,
  big = false,
  page = false,
}: {
  thing: Thing;
  big?: boolean;
  /** On the add-on's own page, where there is room to say it in full. */
  page?: boolean;
}) {
  const t = useT();
  const { setView } = useView();
  const { steps, errors } = useAdding();
  const { item, mine } = thing;
  const key = mine?.key ?? thing.key;
  const step = steps.get(thing.key) ?? steps.get(key);
  const here = !!mine || !!item?.installed;
  const look: Look =
    step ??
    (errorOf(thing, errors) !== undefined
      ? "error"
      : !here
        ? "add"
        : mine?.update
          ? "up"
          : mine?.open && mine.on && !mine.note
            ? "open"
            : "added");
  const word =
    look === "busy"
      ? here
        ? t("Update")
        : t("Add")
      : look === "error"
        ? t("Try again")
        : look === "add"
          ? t("Add")
          : look === "up"
            ? t("Update")
            : look === "open"
              ? t("Open")
              : mine && !mine.on
                ? t("Off")
                : t("Added");
  const full =
    look === "busy"
      ? here
        ? t("Updating")
        : t("Installing")
      : look === "add"
        ? t("Install")
        : look === "done" || look === "added"
          ? t("Installed")
          : word;
  const said = page ? full : word;
  const name = item?.name ?? mine?.name ?? "";
  const idle = look === "busy" || look === "done" || look === "added";
  const press = () => {
    if (idle) return;
    if (look === "open") {
      mine!.open!.first?.();
      setView(mine!.open!.view);
    } else if (here) {
      if (mine?.update) void start(key, mine.update);
    } else if (item) void start(thing.key, () => add(item));
  };
  return (
    <button
      type="button"
      className={big ? "ab-get ab-get-big" : "ab-get"}
      data-look={look}
      data-page={page || undefined}
      // Focus must not fall off the page while the ring turns, so it is never `disabled`.
      aria-disabled={idle || undefined}
      aria-busy={look === "busy" || undefined}
      aria-label={`${said} ${name}`}
      onClick={press}
    >
      <span className="ab-get-word">{said}</span>
      <svg className="ab-get-ring" viewBox="0 0 20 20" aria-hidden>
        <circle cx="10" cy="10" r="8" />
        <circle cx="10" cy="10" r="8" />
      </svg>
      <svg className="ab-get-check" viewBox="0 0 20 20" aria-hidden>
        <path d="M4.5 10.5l3.7 3.7 7.3-8" />
      </svg>
    </button>
  );
}
