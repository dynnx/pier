import SwiftUI
import Observation

/// What the reader is asked to open.
struct MangaReaderSession: Identifiable, Hashable {
    let manga: MangaSummary
    /// Reading order (oldest first).
    let chapters: [MangaChapter]
    let chapterID: String
    /// Zero-based page to open at; nil resumes from the saved or server position.
    var page: Int? = nil
    /// How many pages the chapter had where `page` was counted, when that may have been another source.
    var pagesThere: Int? = nil

    var id: String { "\(chapterID)#\(page ?? -1)" }
}

/// State of the full-screen reader: the open chapter, its pages, the current position, and page turning.
@MainActor
@Observable
final class MangaReaderModel {
    enum Phase: Equatable { case loading, ready, failed(String) }
    enum Landing: Equatable { case page(Int, of: Int?), first, last, resume }

    private(set) var manga: MangaSummary
    private(set) var chapters: [MangaChapter]

    private(set) var chapterIndex: Int
    private(set) var pages: [MangaPageRef] = []
    private(set) var phase: Phase = .loading
    /// Zero-based index of the page being read (the first page of the spread in double mode).
    private(set) var page = 0
    /// Height ÷ width of each decoded page, known once it has loaded.
    private(set) var aspects: [Int: CGFloat] = [:]
    /// Top edge of the viewport inside the long strip, in points.
    private(set) var stripY: CGFloat = 0
    private(set) var stripAnimated = false
    /// A short message shown over the page ("Chapter 13", "End of chapter").
    private(set) var toast: String?
    var hudVisible = false { didSet { if !hudVisible { leaveMenu = nil } } }
    /// Set while the menu shows one of its own lists: back to the first one.
    @ObservationIgnored var leaveMenu: (() -> Void)?

    private(set) var mode: MangaReaderMode { didSet { modeChanged(from: oldValue) } }
    /// Switching direction in a manhwa or manhua is for this reading only: they read left to right, unlike the usual setting.
    /// A comic keeps its own, and starts left to right.
    var rtl: Bool {
        didSet {
            if isComic { Comics.setDirection(rightToLeft: rtl, for: manga.id) }
            else if !MangaLayout.readsLeftToRight(manga.id) { AppSettings.shared[.mangaReaderRTL] = rtl }
        }
    }
    let isComic: Bool
    var autoNext: Bool { didSet { AppSettings.shared[.mangaAutoNextChapter] = autoNext } }
    /// Cut the blank border off pages.
    var crop: Bool { didSet { AppSettings.shared[.mangaCropMargins] = crop; remeasure() } }
    var hasGap: Bool { didSet { AppSettings.shared[.mangaPageGap] = hasGap; relayoutStrip() } }
    var dim: Double { didSet { AppSettings.shared[.mangaDim] = dim } }
    var warmth: Double { didSet { AppSettings.shared[.mangaWarmth] = warmth } }
    var scrollSpeed: Double { didSet { AppSettings.shared[.mangaScrollSpeed] = scrollSpeed } }
    var background: MangaReaderBackground { didSet { AppSettings.shared[.mangaBackground] = background } }
    var invert: Bool { didSet { AppSettings.shared[.mangaInvert] = invert } }
    /// The strip moves by itself.
    private(set) var isScrolling = false
    /// Lasts until the reader closes: nothing is kept here or sent to a list or server.
    var isPrivate = false
    /// Who reads. The profile can be deleted meanwhile, and nothing is kept for the one in its place.
    @ObservationIgnored private let profile = AppSettings.shared.activeProfileID
    var singleCover: Bool { didSet { AppSettings.shared[.mangaSingleCover] = singleCover } }

    @ObservationIgnored private var stripWidth: CGFloat = 1100
    @ObservationIgnored private var viewport: CGFloat = 1080
    @ObservationIgnored private var loadTask: Task<Void, Never>?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var armedForNextChapter = false
    /// Whether a page of this chapter was turned since it was opened. Until then its server hears nothing.
    @ObservationIgnored private var hasTurned = false
    /// Turned back to the last page and no page turned since: another layout doesn't make the chapter read (d185).
    @ObservationIgnored private var onlyLandedOn = false
    @ObservationIgnored private var preloading = Set<Int>()
    @ObservationIgnored private var warmedNextChapter: String?
    /// Pages that didn't load, and the newer list asked for because of them.
    @ObservationIgnored private var failedPages = Set<Int>()
    @ObservationIgnored private var newerPages: [MangaPageRef] = []
    @ObservationIgnored private var askAgainAfter = Date.distantPast

    private static let unknownAspect: CGFloat = 1.42
    private static let preloadAhead = 4
    private static let scrollStep: CGFloat = 0.72

    init(session: MangaReaderSession) {
        manga = session.manga
        chapters = session.chapters
        chapterIndex = session.chapters.firstIndex { $0.id == session.chapterID } ?? 0
        let settings = AppSettings.shared
        let id = session.manga.id, comic = Comics.isComic(id)
        // A server that holds both can't say which a title is, so what it was opened as is remembered.
        if comic, Comics.holds(session.manga.sourceID) == .both, settings[.comicDirections][id] == nil { Comics.setDirection(rightToLeft: false, for: id) }
        isComic = comic
        mode = MangaLayout.mode(for: id)
        rtl = comic ? Comics.readsRightToLeft(id) : settings[.mangaReaderRTL] && !MangaLayout.readsLeftToRight(id)
        autoNext = settings[.mangaAutoNextChapter]
        singleCover = settings[.mangaSingleCover]
        crop = settings[.mangaCropMargins]
        hasGap = settings[.mangaPageGap]
        dim = settings[.mangaDim]
        warmth = settings[.mangaWarmth]
        scrollSpeed = settings[.mangaScrollSpeed]
        background = settings[.mangaBackground]
        invert = settings[.mangaInvert]
        open(chapterIndex, landing: session.page.map { .page($0, of: session.pagesThere) } ?? .resume)
    }

    var chapter: MangaChapter? { chapters.indices.contains(chapterIndex) ? chapters[chapterIndex] : nil }
    var hasNextChapter: Bool { chapterIndex + 1 < chapters.count }
    var hasPreviousChapter: Bool { chapterIndex > 0 }
    var pageCount: Int { pages.count }

    // MARK: Chapters

    private func open(_ index: Int, landing: Landing) {
        guard chapters.indices.contains(index) else { return }
        loadTask?.cancel()
        chapterIndex = index
        let chapter = chapters[index]
        phase = .loading
        pages = []
        aspects = [:]
        preloading = []
        failedPages = []
        newerPages = []
        askAgainAfter = .distantPast
        page = 0
        stripY = 0
        hasTurned = false
        armedForNextChapter = false
        loadTask = Task { [weak self] in
            do {
                let refs = try await MangaCatalog.pages(chapter: chapter.id)
                guard !Task.isCancelled, let self else { return }
                guard !refs.isEmpty else { self.phase = .failed(Comics.words("This chapter has no pages. Its source may have removed it.", self.isComic)); return }
                self.begin(refs, landing: landing, chapter: chapter)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                self?.phase = .failed(error.plainMessage)
            }
        }
    }

    func begin(_ refs: [MangaPageRef], landing: Landing, chapter: MangaChapter) {
        pages = refs
        phase = .ready
        land(landing, chapter: chapter)
    }

    private func land(_ landing: Landing, chapter: MangaChapter) {
        let last = pages.count - 1
        let target: Int
        switch landing {
        case .page(let page, let there):
            // Manga has about the same pages everywhere; webtoons are sliced differently by each source, so there it's how far along.
            if let there, there > 0, abs(there - pages.count) * 6 > there { target = page * pages.count / there } else { target = page }
        case .first: target = 0
        case .last: target = last
        case .resume:
            // The further place counts, this Apple TV's or its server's; a finished chapter restarts from its first page.
            let library = MangaLibraryStore.shared
            let here = MangaPlaces.page(of: library.progress(for: manga.id), in: chapter, among: chapters)
            target = MangaPlaces.page(here: here, in: library.heard(chapter), of: pages.count)
        }
        page = max(0, min(last, target))
        if mode == .double { page = spread(containing: page).first ?? page }
        stripAnimated = false
        stripY = clampStrip(stripTop(of: page))
        // Turning back from the next chapter lands on the last page; that alone doesn't make this one read.
        onlyLandedOn = landing == .last
        positionChanged(records: !onlyLandedOn, turned: false)
    }

    func retry() { open(chapterIndex, landing: .resume) }

    func openNextChapter() {
        guard hasNextChapter else { flash("You are caught up"); return }
        open(chapterIndex + 1, landing: .first)
        flash(chapters[chapterIndex].label)
    }

    func openPreviousChapter(atEnd: Bool = false) {
        guard hasPreviousChapter else { return }
        open(chapterIndex - 1, landing: atEnd ? .last : .first)
        flash(chapters[chapterIndex].label)
    }

    func openChapter(_ index: Int) {
        guard index != chapterIndex || phase != .ready else { return }
        open(index, landing: .resume)
    }

    /// The source is known to send pages in the wrong order.
    var isShuffled: Bool { MangaOrder.isShuffled(manga.sourceID) }

    /// Goes on in another source, at the same chapter.
    func move(to other: MangaSummary) async {
        // A place in shuffled pages means nothing elsewhere.
        let number = chapter?.sortNumber, at = isShuffled ? 0 : page, there = pages.count
        loadTask?.cancel()
        phase = .loading
        do {
            let list = try await MangaCatalog.chapters(other.id).filter { $0.externalURL == nil }
            guard !list.isEmpty else { throw MangaError.server(Comics.words("That source lists no chapters for this title.", isComic)) }
            let same = number.flatMap { n in list.firstIndex { $0.sortNumber == n } }
            let near = number.flatMap { n in list.firstIndex { ($0.sortNumber ?? -1) > n } }
            manga = other
            chapters = list
            open(same ?? near ?? 0, landing: same == nil ? .first : .page(at, of: there))
        } catch { phase = .failed(error.plainMessage) }
    }

    // MARK: Scrolling by itself

    func setScrolling(_ on: Bool) {
        guard on != isScrolling, !on || mode == .strip else { return }
        isScrolling = on
        // Nobody touches the remote meanwhile, and the screen saver must not take that for an empty room.
        UIApplication.shared.isIdleTimerDisabled = on
    }

    /// Where the moving strip has got to.
    func scrolled(to y: CGFloat) {
        guard mode == .strip, phase == .ready else { return }
        stripAnimated = false
        stripY = clampStrip(y)
        syncStripPage()
    }

    func scrolledToEnd() {
        guard isScrolling else { return }
        if autoNext, hasNextChapter { openNextChapter() } else { setScrolling(false); chapterEnd() }
    }

    // MARK: Layout facts

    static let gap: CGFloat = 28

    /// Cropped pages have other shapes: measure them anew, keeping the page.
    private func remeasure() {
        aspects = [:]
        preloading = []
        warmedNextChapter = nil
        relayoutStrip()
    }

    private func relayoutStrip() {
        stripAnimated = false
        stripY = clampStrip(stripTop(of: page))
        positionChanged(records: !onlyLandedOn, turned: false)
    }

    /// Changes the layout of this title, for good.
    func pick(_ new: MangaReaderMode) {
        MangaLayout.pick(new, for: manga.id)
        mode = new
    }

    /// Harbor chooses the layout of this title again.
    func pickAutomatically() {
        MangaLayout.unpick(manga.id)
        mode = MangaLayout.mode(for: manga.id)
        noticeWebtoon()
    }

    // MARK: Bookmarks

    var bookmark: MangaBookmark? { chapter.flatMap { MangaBookmarks.at($0.id, page: page) } }

    func toggleBookmark() {
        guard phase == .ready, let chapter else { return }
        if let bookmark { return MangaBookmarks.remove(bookmark.id) }
        MangaBookmarks.add(MangaBookmark(mangaId: manga.id, title: manga.title, cover: manga.cover, chapterId: chapter.id, chapterNumber: chapter.number,
                                         chapterLabel: chapter.label, page: page, totalPages: pages.count))
    }

    func jump(to bookmark: MangaBookmark) {
        guard let index = chapters.firstIndex(where: { $0.id == bookmark.chapterId })
            ?? chapters.firstIndex(where: { $0.number != nil && $0.number == bookmark.chapterNumber }) else { return flash(Comics.words("This source does not have that chapter", isComic)) }
        open(index, landing: .page(bookmark.page, of: bookmark.totalPages))
    }

    /// Pages several times taller than wide are a webtoon's strips, whatever AniList says or doesn't.
    private func noticeWebtoon() {
        guard mode != .strip, MangaLayout.isOpen(for: manga.id) else { return }
        let seen = aspects.values
        guard seen.count >= 3, seen.filter({ $0 > 2.2 }).count * 2 > seen.count else { return }
        MangaLayout.noteWebtoon(manga.id)
        mode = .strip
    }

    func setAspect(_ index: Int, size: CGSize) {
        guard size.width > 0, size.height > 0, aspects[index] == nil else { return }
        let before = stripTop(of: page)
        aspects[index] = size.height / size.width
        // A page above the reading position just changed height: keep the same content under the viewer's eyes.
        if mode == .strip, index < page {
            stripAnimated = false
            stripY = clampStrip(stripY + stripTop(of: page) - before)
        }
        noticeWebtoon()
    }

    func setViewport(stripWidth: CGFloat, height: CGFloat) {
        guard stripWidth > 0, height > 0, stripWidth != self.stripWidth || height != viewport else { return }
        self.stripWidth = stripWidth
        viewport = height
        stripAnimated = false
        stripY = clampStrip(stripTop(of: page))
    }

    func stripHeight(of index: Int) -> CGFloat { stripWidth * (aspects[index] ?? Self.unknownAspect) + (hasGap ? Self.gap : 0) }

    private func stripTop(of index: Int) -> CGFloat {
        (0..<max(0, min(index, pages.count))).reduce(0) { $0 + stripHeight(of: $1) }
    }
    private var stripTotal: CGFloat { stripTop(of: pages.count) }
    private func clampStrip(_ y: CGFloat) -> CGFloat { max(0, min(max(0, stripTotal - viewport), y)) }

    /// Whether a strip page is close enough to the reading position to hold its image.
    func isNear(_ index: Int) -> Bool { index >= page - 2 && index <= page + Self.preloadAhead }

    // MARK: Spreads

    /// Groups of one or two page indices. Only two measured portrait pages are paired; a wide image or an
    /// unmeasured page stays alone.
    var spreads: [[Int]] {
        var groups: [[Int]] = []
        let smart = isComic || AppSettings.shared[.mangaSmartSpreads]
        func solo(_ i: Int) -> Bool { smart && !((aspects[i] ?? 0) > 0.95) }
        var i = 0
        while i < pages.count {
            if (singleCover && i == 0) || solo(i) || i + 1 >= pages.count || solo(i + 1) {
                groups.append([i]); i += 1
            } else {
                groups.append([i, i + 1]); i += 2
            }
        }
        return groups
    }

    private func spread(containing page: Int) -> [Int] { spreads.first { $0.contains(page) } ?? [page] }

    /// Pages on screen, in physical left-to-right order.
    var visiblePages: [Int] {
        guard mode == .double else { return pages.indices.contains(page) ? [page] : [] }
        let group = spread(containing: page)
        return rtl ? group.reversed() : group
    }

    /// "12" or "12–13".
    var pageLabel: String {
        let shown = (mode == .double ? spread(containing: page) : [page]).map { $0 + 1 }
        return shown.count > 1 ? "\(shown.first ?? 1)–\(shown.last ?? 1)" : "\(shown.first ?? 1)"
    }

    // MARK: Input

    func move(_ direction: MoveCommandDirection) {
        guard phase == .ready else { return }
        setScrolling(false)
        switch (mode, direction) {
        case (.strip, .down): scrollStrip(forward: true)
        case (.strip, .up): scrollStrip(forward: false)
        case (.strip, .right): jumpStrip(forward: true)
        case (.strip, .left): jumpStrip(forward: false)
        case (_, .left): turn(forward: rtl)
        case (_, .right): turn(forward: !rtl)
        case (_, .down): turn(forward: true)
        case (_, .up): turn(forward: false)
        default: break
        }
    }

    private func turn(forward: Bool) {
        let groups = mode == .double ? spreads : pages.indices.map { [$0] }
        guard let position = groups.firstIndex(where: { $0.contains(page) }) else { return }
        let target = position + (forward ? 1 : -1)
        if groups.indices.contains(target) {
            armedForNextChapter = false
            page = groups[target][0]
            positionChanged()
        } else if forward {
            chapterEnd()
        } else if hasPreviousChapter {
            openPreviousChapter(atEnd: true)
        }
    }

    private func scrollStrip(forward: Bool) {
        let limit = max(0, stripTotal - viewport)
        if forward, stripY >= limit - 2 { chapterEnd(); return }
        if !forward, stripY <= 2 {
            if hasPreviousChapter { openPreviousChapter(atEnd: true) }
            return
        }
        armedForNextChapter = false
        stripAnimated = true
        stripY = clampStrip(stripY + (forward ? 1 : -1) * viewport * Self.scrollStep)
        syncStripPage()
    }

    private func jumpStrip(forward: Bool) {
        let target = page + (forward ? 1 : -1)
        if target >= pages.count { chapterEnd(); return }
        guard target >= 0 else { return }
        armedForNextChapter = false
        stripAnimated = true
        stripY = clampStrip(stripTop(of: target))
        page = target
        positionChanged()
    }

    /// The page under the middle of the viewport is the one being read; at the very bottom it is the last page.
    private func syncStripPage() {
        let limit = max(0, stripTotal - viewport)
        var index = pages.count - 1
        if stripY < limit - 2 {
            let center = stripY + viewport / 2
            var top: CGFloat = 0
            for i in pages.indices {
                let height = stripHeight(of: i)
                if center < top + height { index = i; break }
                top += height
            }
        }
        let turned = index != page
        if turned { page = index }
        positionChanged(turned: turned)
    }

    private func chapterEnd() {
        guard hasNextChapter else { flash(Comics.words("Last chapter. You are caught up", isComic)); return }
        if autoNext || armedForNextChapter {
            openNextChapter()
        } else {
            armedForNextChapter = true
            flash(Comics.words("End of chapter. Press again for ", isComic) + Comics.words(chapters[chapterIndex + 1].shortLabel, isComic && chapters[chapterIndex + 1].number != nil))
        }
    }

    private func modeChanged(from old: MangaReaderMode) {
        if mode != .strip { setScrolling(false) }
        guard old != mode, phase == .ready else { return }
        if mode == .double { page = spread(containing: page).first ?? page }
        stripAnimated = false
        stripY = clampStrip(stripTop(of: page))
        positionChanged(records: !onlyLandedOn, turned: false)
    }

    // MARK: Progress and preloading

    private func positionChanged(records: Bool = true, turned: Bool = true) {
        guard phase == .ready, let chapter else { return }
        if records { onlyLandedOn = false }
        let furthest = mode == .double ? (spread(containing: page).last ?? page) : page
        if turned || records && furthest >= pages.count - 1 { hasTurned = true }
        if records, !isPrivate, AppSettings.shared.activeProfileID == profile {
            let library = MangaLibraryStore.shared
            library.record(manga: manga, chapter: chapter, page: furthest, totalPages: pages.count,
                           keepsPlace: MangaPlaces.standsIn(chapter, for: library.progress(for: manga.id), in: chapters), tells: hasTurned)
        }
        preload(from: furthest)
    }

    private func preload(from index: Int) {
        let wanted = (max(0, index - 1)...min(pages.count - 1, index + Self.preloadAhead)).filter { aspects[$0] == nil && !preloading.contains($0) }
        let chapterID = chapter?.id, crop = crop
        for i in wanted {
            preloading.insert(i)
            let ref = pages[i]
            Task { [weak self] in
                let image = await MangaPageLoader.shared.load(ref, crop: crop)
                guard let self, self.chapter?.id == chapterID, self.crop == crop else { return }
                self.preloading.remove(i)
                if let image { self.setAspect(i, size: image.size) } else { self.pageFailed(i) }
            }
        }
        // Near the end, fetch the next chapter's page list and its first pages so the hand-over is instant.
        if index >= pages.count - 3, hasNextChapter {
            let next = chapters[chapterIndex + 1].id
            guard warmedNextChapter != next else { return }
            warmedNextChapter = next
            Task.detached(priority: .utility) {
                guard let refs = try? await MangaCatalog.pages(chapter: next) else { return }
                MangaPageLoader.shared.prefetch(Array(refs.prefix(3)), crop: crop)
            }
        }
    }

    /// Some sources' addresses stop working after a while. The list is asked for again, at most every few minutes,
    /// and only pages that aren't there yet get their new address: the others would blink.
    func pageFailed(_ index: Int) {
        guard phase == .ready, pages.indices.contains(index), let chapter = chapter?.id else { return }
        failedPages.insert(index)
        if useNewerPages() { return }
        guard Date() >= askAgainAfter else { return }
        askAgainAfter = Date().addingTimeInterval(5 * 60)
        Task { [weak self] in
            let refs = try? await MangaCatalog.pages(chapter: chapter, fresh: true)
            guard let self, self.chapter?.id == chapter, self.phase == .ready else { return }
            // Out of reach right now: that says nothing about the addresses.
            guard let refs, !refs.isEmpty else { self.askAgainAfter = Date().addingTimeInterval(30); return }
            guard refs.count == self.pages.count else { return }
            self.newerPages = refs
            if self.useNewerPages() { self.preload(from: self.page) }
        }
    }

    /// Whether any page got another address.
    private func useNewerPages() -> Bool {
        let (next, changed) = Self.renewed(pages, from: newerPages, missing: pages.indices.filter { aspects[$0] == nil || failedPages.contains($0) })
        guard !changed.isEmpty else { return false }
        pages = next
        failedPages.subtract(changed)
        preloading.subtract(changed)
        return true
    }

    nonisolated static func renewed(_ pages: [MangaPageRef], from newer: [MangaPageRef], missing: [Int]) -> (pages: [MangaPageRef], changed: [Int]) {
        guard newer.count == pages.count else { return (pages, []) }
        var out = pages
        let changed = missing.filter { newer[$0].url != pages[$0].url }
        for index in changed { out[index] = newer[index] }
        return (out, changed)
    }

    private func flash(_ message: String) {
        toastTask?.cancel()
        toast = message
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2.4))
            if !Task.isCancelled { self?.toast = nil }
        }
    }

    func close() {
        setScrolling(false)
        loadTask?.cancel()
        MangaLibraryStore.shared.flush()
    }
}
