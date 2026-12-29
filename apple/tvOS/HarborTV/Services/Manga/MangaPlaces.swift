import Foundation

/// Where reading goes on, by the same rules as on the iPhone.
enum MangaPlaces {
    /// The chapter reading goes on in. Another chapter language has ids of its own, so there the number counts: the same one, else the next one up.
    static func chapter(of saved: MangaProgressEntry, in chapters: [MangaChapter]) -> (index: Int, isSame: Bool)? {
        if let i = chapters.firstIndex(where: { $0.id == saved.chapterID }) { return (i, true) }
        guard !chapters.isEmpty, let number = saved.chapterNumber.flatMap(Double.init) else { return nil }
        if let i = chapters.firstIndex(where: { $0.sortNumber == number }) { return (i, true) }
        return (chapters.firstIndex { ($0.sortNumber ?? -1) > number } ?? chapters.count - 1, false)
    }

    /// Whether a chapter is only opened because the list ends before the one in progress, as another chapter language's may.
    /// Reading it doesn't take the further place away.
    static func standsIn(_ chapter: MangaChapter, for saved: MangaProgressEntry?, in chapters: [MangaChapter]) -> Bool {
        guard let saved, let (i, isSame) = Self.chapter(of: saved, in: chapters), !isSame, chapters[i].id == chapter.id,
              let number = saved.chapterNumber.flatMap(Double.init), let here = chapter.sortNumber else { return false }
        return here < number
    }

    /// This Apple TV's page in a chapter when it is the one in progress.
    static func page(of saved: MangaProgressEntry?, in chapter: MangaChapter, among chapters: [MangaChapter]) -> Int? {
        guard let saved, !saved.completed else { return nil }
        let isIt = saved.chapterID == chapter.id || !chapters.contains { $0.id == saved.chapterID }
            && chapter.sortNumber.map { $0 == saved.chapterNumber.flatMap(Double.init) } == true
        return isIt ? max(0, saved.page) : nil
    }

    /// The page a chapter opens at. `here` is this Apple TV's page in it, nil when it isn't the chapter in progress.
    static func page(here: Int?, in chapter: MangaChapter, of pages: Int) -> Int {
        guard let here, here > 0 else { return (chapter.serverRead ? nil : chapter.serverPage) ?? 0 }
        return isFinished(chapter, after: here, of: pages) ? max(0, pages - 1) : max(here, chapter.serverPage ?? 0)
    }

    /// Finished on its server after this Apple TV got to `here`. A server may keep "read" while a chapter is read again; then its page tells.
    static func isFinished(_ chapter: MangaChapter, after here: Int, of pages: Int) -> Bool {
        guard chapter.serverRead else { return false }
        guard let there = chapter.serverPage else { return true }
        return there > here && there >= pages - 1
    }
}
