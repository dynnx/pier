import { useEffect, useMemo, useState } from "react";
import type { EBook } from "@/lib/ebook/api";
import { eBookReadLater, ebookLibrary, favoriteEBooks } from "@/lib/ebook/library";
import { loadEBookResume, type EBookResume } from "@/lib/ebook/reader-state";

export type BookEntry = { ebook: EBook; resume: EBookResume };

/** Books from the library, favourites and read later that have a place saved, newest first. */
export function useEBookResumes(profile: string): BookEntry[] {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener("harbor:ebook-resume", bump);
    window.addEventListener("harbor:ebook-library", bump);
    return () => {
      window.removeEventListener("harbor:ebook-resume", bump);
      window.removeEventListener("harbor:ebook-library", bump);
    };
  }, []);
  return useMemo(() => {
    const books = new Map<string, EBook>();
    for (const ebook of [...ebookLibrary(), ...favoriteEBooks(), ...eBookReadLater()])
      if (!books.has(ebook.id)) books.set(ebook.id, ebook);
    const out: BookEntry[] = [];
    for (const ebook of books.values()) {
      const resume = loadEBookResume(profile, ebook.id);
      if (resume) out.push({ ebook, resume });
    }
    return out.sort((a, b) => b.resume.updatedAt - a.resume.updatedAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, version]);
}
