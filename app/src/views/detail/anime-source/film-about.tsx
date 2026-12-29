import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";

type Person = { id: number; name: string; role?: string };
export type FilmFacts = {
  title: string;
  year?: string | null;
  runtime?: string | null;
  genres: string[];
  overview?: string;
  directors: Person[];
  cast: Person[];
  /** The button that saves it, which else stands under the title. */
  keep?: ReactNode;
};

function Name({ person }: { person: Person }) {
  const { openPerson } = useView();
  if (!person.id) return <bdi>{person.name}</bdi>;
  return (
    <button
      type="button"
      onClick={() => openPerson(person.id)}
      className="rounded-sm text-start underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <bdi>{person.name}</bdi>
    </button>
  );
}

const LABEL = "text-[13.5px] text-ink-subtle";

/** What one film is, in the place where a series has its seasons and episodes. */
export function FilmFactsLine({ film }: { film: FilmFacts }) {
  const t = useT();
  const rows: Array<[string, ReactNode]> = [];
  const names = (people: Person[]) =>
    people.map((p, i) => (
      <span key={`${p.id}:${p.name}`}>
        {i > 0 && ", "}
        <Name person={p} />
      </span>
    ));
  if (film.directors.length > 0)
    rows.push([t("Director"), names(film.directors.slice(0, 2))]);
  if (film.cast.length > 0) rows.push([t("detail.cast"), names(film.cast.slice(0, 4))]);
  if (film.runtime) rows.push([t("Runtime"), film.runtime]);
  if (film.year) rows.push([t("Year"), film.year]);
  if (rows.length === 0) return null;
  return (
    <dl data-film-facts="" className="flex flex-wrap gap-x-14 gap-y-4 pt-3">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className={LABEL}>{label}</dt>
          <dd className="mt-1 text-[17px] text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
