import Foundation

/// Where reading goes on: here, or where the title's own server says another device got to.
enum MangaPlaces {
    /// The chapter reading goes on in. Another chapter language has ids of its own, so there the number counts: the same one, else the next one up.
    static func chapter(of saved: MangaProgressEntry, in chapters: [MangaChapter]) -> (index: Int, isSame: Bool)? {
        if let i = chapters.firstIndex(where: { $0.id == saved.chapterId }) { return (i, true) }
        guard !chapters.isEmpty, let number = saved.chapterNumber.flatMap(Double.init) else { return nil }
        if let i = chapters.firstIndex(where: { $0.chapter.flatMap(Double.init) == number }) { return (i, true) }
        return (chapters.firstIndex { ($0.chapter.flatMap(Double.init) ?? -1) > number } ?? chapters.count - 1, false)
    }

    /// Whether a chapter is only opened because the list ends before the one in progress, as another chapter language's may.
    /// Reading it doesn't take the further place away.
    static func standsIn(_ chapter: MangaChapter, for saved: MangaProgressEntry?, in chapters: [MangaChapter]) -> Bool {
        guard let saved, let (i, isSame) = Self.chapter(of: saved, in: chapters), !isSame, chapters[i].id == chapter.id,
              let number = saved.chapterNumber.flatMap(Double.init), let here = chapter.chapter.flatMap(Double.init) else { return false }
        return here < number
    }

    /// This device's page in a chapter, counted from zero, when it is the one in progress.
    static func page(of saved: MangaProgressEntry?, in chapter: MangaChapter, among chapters: [MangaChapter]) -> Int? {
        guard let saved, saved.completed != true else { return nil }
        let isIt = saved.chapterId == chapter.id || !chapters.contains { $0.id == saved.chapterId }
            && chapter.chapter.flatMap(Double.init).map { $0 == saved.chapterNumber.flatMap(Double.init) } == true
        return isIt ? max(0, saved.page - 1) : nil
    }

    /// The page a chapter opens at, counted from zero. `here` is this device's page in it, nil when it isn't the chapter in progress.
    static func page(here: Int?, in chapter: MangaChapter, of pages: Int) -> Int {
        guard let here, here > 0 else { return (chapter.serverRead ? nil : chapter.serverPage) ?? 0 }
        return isFinished(chapter, after: here, of: pages) ? max(0, pages - 1) : max(here, chapter.serverPage ?? 0)
    }

    /// Finished on its server after this device got to `here`. A server may keep "read" while a chapter is read again; then its page tells.
    static func isFinished(_ chapter: MangaChapter, after here: Int, of pages: Int) -> Bool {
        guard chapter.serverRead else { return false }
        guard let there = chapter.serverPage else { return true }
        return there > here && there >= pages - 1
    }

    /// Whether the page in front was turned to. Opening a chapter isn't reading, so until then its server hears nothing.
    struct Turns {
        /// The page it opened at.
        private(set) var start = 0
        private(set) var hasTurned = false
        init(start: Int = 0) { self.start = start }
        /// The screen came up with this page in front: with two side by side, the second one of the pair it opened at.
        mutating func opened(at page: Int) { if !hasTurned { start = page } }
        mutating func tells(_ page: Int, done: Bool) -> Bool {
            if done || page != start { hasTurned = true }
            return hasTurned
        }
    }

    /// The first chapter after one finished on the server that isn't finished there too.
    static func next(after i: Int, in chapters: [MangaChapter]) -> Int { chapters.indices.first { $0 > i && !chapters[$0].serverRead } ?? i }
}
