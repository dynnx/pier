import { soraLinkTarget } from "@/lib/addon-formats/sora";
import { normalizeRepoUrl } from "@/lib/streams/plugins/manifest";
import type { RepoView } from "./types";

type Place = { file: string; branch: string };

const GITHUB_PAGE = /^(www\.)?github\.com$/i;
const GITHUB_FILE = /^raw\.githubusercontent\.com$/i;
const MAIN = new Set(["main", "master"]);

/** Where a link leads. GitHub shows one file under many addresses, so those are taken apart. */
function placeOf(raw: string): Place | null {
  const text = raw.trim();
  const link = soraLinkTarget(text) ?? text;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`);
    const page = GITHUB_PAGE.test(url.hostname);
    const [owner, repo, ...parts] = url.pathname.split("/").filter(Boolean);
    if (!(page || GITHUB_FILE.test(url.hostname)) || !owner || !repo)
      return { file: normalizeRepoUrl(raw), branch: "" };
    const named = !page || /^(tree|blob|raw)$/.test(parts[0] ?? "");
    const rest = named ? parts.slice(page ? 1 : 0) : ["HEAD", ...parts];
    if (rest[0] === "refs" && rest[1] === "heads") rest.splice(0, 2);
    const [branch = "HEAD", ...path] = rest;
    if (!/\.json$/i.test(path.at(-1) ?? "")) path.push("manifest.json");
    const from = `${owner}/${repo.replace(/\.git$/i, "")}`.toLowerCase();
    return { file: `github:${from}/${path.join("/")}`, branch };
  } catch {
    return null;
  }
}

/** The same file for sure. HEAD stands for the main branch, which is called main or master. */
export function sameListAddress(a: string, b: string): boolean {
  if (a === b) return true;
  const [one, other] = [placeOf(a), placeOf(b)];
  if (!one || !other || one.file !== other.file) return false;
  if (one.branch === other.branch) return true;
  return (
    (one.branch === "HEAD" && MAIN.has(other.branch)) ||
    (other.branch === "HEAD" && MAIN.has(one.branch))
  );
}

/** What a link answered: the name of the list and those of the add-ons in it. */
export type ListAnswer = { name: string; names: string[] };

const alike = (repo: RepoView, { name, names }: ListAnswer): boolean =>
  names.length > 0 &&
  repo.name === name &&
  JSON.stringify(repo.entries.map((entry) => entry.name).sort()) ===
    JSON.stringify([...names].sort());

/**
 * The list a link leads to, when it is here already. A repository can have both a main and a
 * master branch with different lists, so those two are one only when they also answer the same.
 */
export function heldList(repos: RepoView[], url: string, answer?: ListAnswer) {
  const twin = (repo: RepoView): boolean => {
    const [one, other] = [placeOf(repo.url), placeOf(url)];
    return (
      !!one &&
      !!other &&
      one.file === other.file &&
      MAIN.has(one.branch) &&
      MAIN.has(other.branch) &&
      !!answer &&
      alike(repo, answer)
    );
  };
  return (
    repos.find((repo) => repo.url === url) ??
    repos.find((repo) => sameListAddress(repo.url, url)) ??
    repos.find(twin)
  );
}
