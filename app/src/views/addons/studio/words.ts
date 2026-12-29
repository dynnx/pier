import { errorText } from "@/views/settings/plugins-panel/copy";
import {
  LinkError,
  unusedCount,
  type AddonCover,
  type AddonFamily,
  type Unused,
} from "@/lib/addons-store/link-kind";

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Two of one name can be on the same site, so the whole address is said. */
export const placeOf = (url: string): string => url.replace(/^https?:\/\//i, "");

export type T = (key: string, vars?: Record<string, string | number>) => string;

/** The filters, in the order they stand on the page. */
export const COVERS: AddonCover[] = [
  "video",
  "anime",
  "manga",
  "comics",
  "books",
  "subtitles",
  "live",
  "sports",
  "sites",
];

export function coverLabel(t: T, cover: AddonCover): string {
  switch (cover) {
    case "video":
      return t("Movies and TV");
    case "anime":
      return t("Anime");
    case "manga":
      return t("Manga");
    case "comics":
      return t("Comics");
    case "books":
      return t("Books");
    case "subtitles":
      return t("Subtitles");
    case "live":
      return t("Live TV");
    case "sports":
      return t("Sports");
    case "sites":
      return t("Video sites");
  }
}

export const coversText = (t: T, covers: readonly AddonCover[]): string =>
  covers.map((cover) => coverLabel(t, cover)).join(", ");

/** Who the add-on was made for. These are names, so none is translated. */
export function familyLabel(family: AddonFamily): string {
  switch (family) {
    case "stremio":
      return "Stremio";
    case "seanime":
      return "Seanime";
    case "sora":
      return "Sora";
    case "aidoku":
      return "Aidoku";
    case "mangayomi":
      return "Mangayomi";
    case "lnreader":
      return "LNReader";
    case "grayjay":
      return "Grayjay";
    case "android":
      return "CloudStream";
    case "script":
      return "Nuvio";
    case "harbor":
      return "Pier";
  }
}

/** What is in a list Pier can use nothing of. */
function nothingText(t: T, unused?: Unused): string {
  const count = unused ? unusedCount(unused) : 1;
  // All of them are made for another app, and work as they should there.
  if (unused?.family === "seanime" && !unused.other)
    return count > 1
      ? t(
          "This list has {count} add-ons for the Seanime app itself. None of them is an anime or manga source, so Pier has nothing to install.",
          { count },
        )
      : t(
          "This add-on is for the Seanime app itself. It is not an anime or manga source, so Pier has nothing to install.",
        );
  return count > 1
    ? t("Pier can't run any of the {count} add-ons in this list, so there is nothing to install.", {
        count,
      })
    : t("Pier can't run this add-on, so there is nothing to install.");
}

/** The same by kind: "Plugins: 57 · Custom sources: 11". Nothing when there is only one. */
export function unusedText(t: T, unused: Unused): string {
  const { plugins, sources, other } = unused;
  if (!(plugins + sources) || unusedCount(unused) < 2) return "";
  return [
    plugins && t("Plugins: {count}", { count: plugins }),
    sources && t("Custom sources: {count}", { count: sources }),
    other && t("Others: {count}", { count: other }),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Why a link can't be added, in words that say what to do about it. */
export function linkErrorText(t: T, error: unknown): string {
  if (!(error instanceof LinkError)) return errorText(t, error);
  switch (error.problem) {
    case "empty":
      return t("Paste a link first.");
    case "bad-link":
      return t("That is not a web address.");
    case "app-link":
      return t("That link opens another app. Copy the https link of the add-on instead.");
    case "no-answer":
      return t("That link did not answer. Check it, or try again later.");
    case "mihon":
      return t("That is a Mihon or Tachiyomi list. Pier can't run those.");
    case "paperback":
      return t("That is a Paperback list. Pier can't run those.");
    case "cannot-run":
      return nothingText(t, error.unused);
    case "unknown":
      return t(
        "Pier doesn't know what this is. It needs the link of an add-on, or of a list of add-ons.",
      );
  }
}

/** The directory writes its categories in lower case. */
export const categoryName = (t: T, name: string) => {
  const title = name.replace(/\b(tv|http|nsfw)\b/gi, (word) => word.toUpperCase());
  return t(title[0].toUpperCase() + title.slice(1));
};
