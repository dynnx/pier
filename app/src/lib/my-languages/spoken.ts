import { parseLanguages } from "@/lib/streams/parser/parser-language";
import { withoutSubtitleWords } from "@/lib/stream-voices";
import { isKnownLanguage, normalizeLang } from "@/lib/subtitles/language";

export type Heard = {
  audioLanguages?: string[] | null;
  name?: string | null;
  title?: string | null;
  description?: string | null;
  behaviorHints?: { filename?: string };
  resolvedFilename?: string | null;
};
export type Spoken = {
  /** Those it names, the region with them where it says so. */
  languages: string[];
  /** It says "Multi" or "Dual" without naming all of them. */
  several: boolean;
};

/** "Iron Man", "Dan", "Tel": words of a title that are also short for a language. */
const SHORT =
  /(?<![\p{L}\d])(?:man|dan|rom|lat|fin|nor|ron|pol|tel|tam|chi|spa|por|tha|ara|hun|fra|ces|dut|heb)(?![\p{L}\d])/giu;
const BRAZIL =
  /(?<![\p{L}\d])(?:pt[\s._-]?br|dublado|brazil(?:ian)?|brasil(?:eiro)?)(?![\p{L}\d])|🇧🇷/iu;
const PORTUGAL = /(?<![\p{L}\d])pt[\s._-]?pt(?![\p{L}\d])|🇵🇹/iu;
const LATIN =
  /(?<![\p{L}\d])(?:latino|latam|es[\s._-]?(?:419|mx|la))(?![\p{L}\d])|🇲🇽|🇦🇷|🇨🇴|🇨🇱|🇵🇪/iu;
const SPAIN = /(?<![\p{L}\d])(?:castellano|castilian|es[\s._-]?es)(?![\p{L}\d])|🇪🇸/iu;
const SEVERAL = /(?<![\p{L}\d])(?:dual(?!!)|multi)(?![\p{L}\d]|[\s._-]*sub)/iu;

/** Other ways to write a dub that the parser of releases does not know. */
const FRENCH = /(?<![\p{L}\d])(?:VF[IOQF2]?|TRUEFRENCH)(?![\p{L}\d])/u;

const NAMES =
  "arabic|chinese|czech|danish|dutch|english|finnish|french|german|greek|hebrew|hindi|hungarian|italian|japanese|korean|norwegian|polish|portuguese|romanian|russian|spanish|swedish|tamil|telugu|thai|turkish|ukrainian|vietnamese";
const NAME = new RegExp(`(?<![\\p{L}\\d])(?:${NAMES})(?![\\p{L}\\d])`, "giu");
/** "The Italian Job": a name of a language that goes on as a title does. */
const IN_TITLE = new RegExp(
  `(^|[/\\]]|(?<![\\p{L}\\d])(?:the|a|an))([\\s._]*)(?:${NAMES})(?=[\\s._]+(?!(?:${NAMES}|dub|sub|audio|version|server|dual|multi|with|and|web|blu|hd|uhd|hdr|cam|remux|season|episode)\\w*(?![\\p{L}]))\\p{L}{3,})`,
  "gimu",
);
const BEFORE_YEAR = /^([^\n:|\[\]]*?)(?=[\s._(]+(?:19|20)\d\d(?![\dp]))/gmu;

/** Without the languages that are only words of its title. */
const withoutTitleWords = (text: string): string =>
  text
    .replace(BEFORE_YEAR, (title) =>
      // "Ferry.HINDI.2024": in capitals inside a title that is not, it is a mark.
      title.replace(NAME, (w) =>
        w === w.toUpperCase() && title !== title.toUpperCase() ? w : " ",
      ),
    )
    .replace(IN_TITLE, "$1$2");

const read = new WeakMap<object, Spoken>();
/** What is spoken in a source, as far as it says so; languages of its subtitles do not count. */
export function spokenIn(s: Heard): Spoken {
  const known = read.get(s);
  if (known) return known;
  const whole = [s.name, s.title, s.description, s.behaviorHints?.filename, s.resolvedFilename]
    .filter(Boolean)
    .join("\n");
  const said = (s.audioLanguages ?? []).filter((l) => l && !/^(?:multi|unknown)$/i.test(l));
  // A short word counts in capitals only, as releases write it.
  const text = withoutTitleWords(withoutSubtitleWords(whole)).replace(SHORT, (w) =>
    w === w.toUpperCase() ? w : " ",
  );
  const inWords = new Set(parseLanguages(whole));
  const left = new Set(parseLanguages(text));
  const heard = said.filter((l) => !inWords.has(l) || left.has(l));
  const extra = (l: string, there: boolean) =>
    there && !heard.some((h) => normalizeLang(h).split("-")[0] === normalizeLang(l)) ? [l] : [];
  const all = [
    ...heard,
    ...extra("French", FRENCH.test(text)),
    ...extra("Portuguese", BRAZIL.test(text) || PORTUGAL.test(text)),
    ...extra("Spanish", LATIN.test(text)),
  ];
  const languages = [...new Set(all.flatMap((l) => region(l, text)))];
  const several = whole ? SEVERAL.test(text) : (s.audioLanguages ?? []).includes("Multi");
  const out = { languages, several: several && languages.length < 2 };
  read.set(s, out);
  return out;
}

function region(language: string, text: string): string[] {
  const code = normalizeLang(language);
  if (code.startsWith("pt") && BRAZIL.test(text))
    return PORTUGAL.test(text) ? ["Portuguese", "Portuguese (Brazil)"] : ["Portuguese (Brazil)"];
  if (code === "es" && LATIN.test(text))
    return SPAIN.test(text) ? ["Spanish", "Spanish (Latin America)"] : ["Spanish (Latin America)"];
  return [language];
}

/** The same language; "close" when only its region is another one or is not said. */
export function speaks(languages: string[], wanted: string): "yes" | "close" | null {
  const want = normalizeLang(wanted);
  const codes = languages.map(normalizeLang);
  if (codes.includes(want)) return "yes";
  const base = want.split("-")[0];
  return isKnownLanguage(want) && codes.some((c) => c.split("-")[0] === base) ? "close" : null;
}

/** How often each language is spoken in what was found. */
export function languagesFound(streams: Heard[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const s of streams)
    for (const l of spokenIn(s).languages) count.set(l, (count.get(l) ?? 0) + 1);
  return count;
}
