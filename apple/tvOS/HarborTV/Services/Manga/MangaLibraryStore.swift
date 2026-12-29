import Foundation
import Observation

/// A short copy of which chapters of a series were read to the end, as runs of chapter numbers. It is kept in settings,
/// because the full marks live in the Caches folder, which tvOS may empty.
struct MangaReadRuns: Codable, Hashable {
    /// [first, last], in order.
    var runs: [[Double]] = []
    /// Seconds since 1970.
    var changed: Double = 0
    /// The full marks were lost and have to come from here.
    var lost: Bool?

    static let most = 40

    func has(_ number: Double) -> Bool { runs.contains { $0.count == 2 && $0[0] <= number && number <= $0[1] } }

    /// Read chapters that follow each other in the source's own list become one run, so an unread one is never swallowed.
    init(read: Set<String>, of chapters: [MangaChapter], at date: Date = Date()) {
        var from: Double?, to = 0.0, runs: [[Double]] = []
        func close() { if let first = from { runs.append([first, to]) }; from = nil }
        // Two versions of one chapter count as read when either is.
        let numbers = Dictionary(grouping: chapters.filter { $0.sortNumber != nil }) { $0.sortNumber ?? 0 }
        for number in numbers.keys.sorted() {
            guard numbers[number]?.contains(where: { read.contains($0.id) }) == true else { close(); continue }
            if from == nil { from = number }
            to = number
        }
        close()
        self.runs = Array(runs.suffix(Self.most))
        changed = date.timeIntervalSince1970
    }

    mutating func add(_ number: Double) {
        guard !has(number) else { return }
        // The next whole chapter joins on; if one in between is unread, the next look at the whole list puts it right.
        if let at = runs.firstIndex(where: { $0.count == 2 && number > $0[1] && number - $0[1] <= 1 }) { runs[at][1] = number; return }
        runs = Array((runs + [[number, number]]).sorted { $0[0] < $1[0] }.suffix(Self.most))
    }

    mutating func take(_ number: Double) {
        runs = runs.flatMap { run -> [[Double]] in
            guard run.count == 2, run[0] <= number, number <= run[1] else { return [run] }
            return [[run[0], number.rounded(.up) - 1], [number.rounded(.down) + 1, run[1]]].filter { $0[0] <= $0[1] }
        }
    }
}

extension SettingKey where Value == [String: MangaReadRuns] {
    static let mangaReadRuns = SettingKey("manga.read.runs", default: [:])
}

/// The active profile's manga library: followed titles, reading history ("continue reading") and per-chapter read marks.
/// The newest follows and history live in settings, which tvOS keeps. Longer lists (a library brought from another app)
/// go on in the Caches folder, with the Pier account as the durable copy; so do the read marks, with the Suwayomi
/// server's own read flags.
@MainActor
@Observable
final class MangaLibraryStore {
    static let shared = MangaLibraryStore()

    private static let historyLimit = CloudLibrary.maxItems
    static let continueReadingLimit = 24
    private static let followLimit = CloudLibrary.maxItems
    /// What fits in settings.
    private static let keptHistory = 60, keptFollows = 200
    private static let pushDelay: Duration = .milliseconds(1500)

    private(set) var follows: [MangaSummary] = [] { didSet { forgetNames() } }
    /// Newest first, one entry per title.
    private(set) var history: [MangaProgressEntry] = [] { didSet { forgetNames() } }
    /// Manga id → ids of chapters read to the end.
    private(set) var readChapters: [String: Set<String>] = [:]

    @ObservationIgnored private var pendingPushes: [String: (entry: MangaProgressEntry, task: Task<Void, Never>)] = [:]
    /// Chapters whose place is on its way to their server.
    @ObservationIgnored private var sending: [String: Int] = [:]
    /// What a chapter's server was told since the list here was read, by chapter.
    @ObservationIgnored private var told: [String: (page: Int, at: Date)] = [:]
    @ObservationIgnored private var readWrite: Task<Void, Never>?
    @ObservationIgnored private var listWrite: Task<Void, Never>?
    @ObservationIgnored private var observer: NSObjectProtocol?

    private init() {
        reload()
        observer = NotificationCenter.default.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reload() }
        }
    }

    private var readFile: String { AppSettings.shared.profileFile("manga-read") }

    private func reload() {
        flush()
        told = [:]
        readLists()
        let stored = DiskCache.data.load([String: [String]].self, readFile)
        readChapters = (stored ?? [:]).mapValues(Set.init)
        let runs = AppSettings.shared[.mangaReadRuns]
        if stored == nil, runs.values.contains(where: { $0.lost != true }) {
            AppSettings.shared[.mangaReadRuns] = runs.mapValues { var one = $0; one.lost = true; return one }
        }
    }

    // MARK: Long lists

    private struct Lists: Codable { var follows: [MangaSummary]; var history: [MangaProgressEntry] }
    private var listFile: String { AppSettings.shared.profileFile("manga-library") }

    private func readLists() {
        var follows = AppSettings.shared[.mangaFollows], history = AppSettings.shared[.mangaProgress]
        if follows.count >= Self.keptFollows || history.count >= Self.keptHistory, let file = DiskCache.data.load(Lists.self, listFile) {
            let removals = MangaShelf.shared.removals
            // Nothing is asked of MangaTracking here: it may be waiting for this.
            func names(_ id: String, _ al: Int?) -> [String] {
                LibraryTitle.names(RemoteManga.shared(id), MangaTracking.unsourced(id) ?? al ?? AppSettings.shared[.mangaLinks][id]?.anilistID) + [id]
            }
            if follows.count >= Self.keptFollows {
                let held = LibraryIndex(follows) { names($0.id, $0.anilistID) }
                follows += file.follows.filter { one in
                    let names = names(one.id, one.anilistID)
                    return !held.has(names) && !removals.isGone(.follow, names, at: MangaShelf.milliseconds(one.followedAt))
                }
            }
            if history.count >= Self.keptHistory {
                let held = LibraryIndex(history) { names($0.id, $0.anilistID) }
                history += file.history.filter { one in
                    let names = names(one.id, one.anilistID)
                    return !held.has(names) && !removals.isGone(.reading, names, at: MangaShelf.milliseconds(one.updatedAt))
                }
            }
        }
        (self.follows, self.history) = (follows, history)
    }

    private func saveFollows() {
        AppSettings.shared[.mangaFollows] = Array(follows.prefix(Self.keptFollows))
        saveLists()
    }
    private func saveHistory() {
        AppSettings.shared[.mangaProgress] = Array(history.prefix(Self.keptHistory))
        saveLists()
    }
    private func saveLists() {
        listWrite?.cancel()
        let file = listFile
        guard follows.count > Self.keptFollows || history.count > Self.keptHistory else { return DiskCache.data.remove(file) }
        let lists = Lists(follows: follows, history: history)
        listWrite = Task.detached(priority: .utility) {
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { DiskCache.data.save(file, lists) }
        }
    }

    // MARK: Names

    /// With thousands of titles these are looked up, not searched.
    private struct Names { var version: Int; var followed: Set<String>; var history: [String: [MangaProgressEntry]] }
    @ObservationIgnored private var names: Names?
    @ObservationIgnored private var anilistIDs: [String: Int]?
    private func forgetNames() { (names, anilistIDs) = (nil, nil) }

    private func currentNames() -> Names {
        let tracking = MangaTracking.shared
        // Says which lists and matches this depends on, also when it is at hand.
        _ = (follows.count, history.count, tracking.links.count)
        if let names, names.version == tracking.version { return names }
        let new = Names(version: tracking.version, followed: Set(follows.flatMap { [$0.id, tracking.series($0.id)] }),
                        history: Dictionary(grouping: history) { tracking.series($0.id) })
        names = new
        return new
    }
    /// Where a series stands, in whichever sources it was read.
    func history(ofSeries series: String) -> [MangaProgressEntry] { currentNames().history[series] ?? [] }
    /// The AniList entry a title on the lists came with.
    func anilistID(_ mangaID: String) -> Int? {
        _ = (follows.count, history.count)
        let all = anilistIDs ?? Dictionary(history.compactMap { e in e.anilistID.map { (e.id, $0) } } + follows.compactMap { f in f.anilistID.map { (f.id, $0) } },
                                           uniquingKeysWith: { a, _ in a })
        anilistIDs = all
        return all[mangaID]
    }

    // MARK: Follows

    /// A followed title stays one whichever source it is opened from.
    func isFollowing(_ id: String) -> Bool {
        let names = currentNames().followed
        return names.contains(id) || names.contains(MangaTracking.shared.series(id))
    }

    func setFollowing(_ manga: MangaSummary, _ following: Bool) {
        let tracking = MangaTracking.shared, series = tracking.series(manga.id)
        var list = follows.filter { $0.id != manga.id && tracking.series($0.id) != series }
        let known = follows.lazy.filter { $0.id == manga.id || tracking.series($0.id) == series }.compactMap(\.followedAt).max()
        let at = MangaShelf.shared.moment(manga.id, in: .follow, after: known)
        if following {
            var slim = manga
            // Keep the stored list small: the title page reloads the synopsis anyway.
            slim.overview = nil
            slim.genres = Array(manga.genres.prefix(4))
            slim.followedAt = Date(timeIntervalSince1970: at / 1000)
            slim.anilistID = manga.anilistID ?? tracking.anilistID(manga.id)
            list.insert(slim, at: 0)
            MangaShelf.shared.changed(manga.id, in: .follow, removed: false, at: at)
        } else {
            MangaShelf.shared.changed(manga.id, in: .follow, removed: true, at: at)
        }
        follows = Array(list.prefix(Self.followLimit))
        saveFollows()
        NotificationCenter.default.post(name: .harborLibraryChanged, object: nil)
        CloudSync.shared.changedLibrary()
        Task { await MangaCatalog.setInServerLibrary(manga.id, following) }
    }

    func toggleFollow(_ manga: MangaSummary) { setFollowing(manga, !isFollowing(manga.id)) }

    // MARK: History

    func progress(for mangaID: String) -> MangaProgressEntry? { history.first { $0.id == mangaID } }

    /// Titles to resume, newest first.
    var continueReading: [MangaProgressEntry] { Array(history.prefix(Self.continueReadingLimit)) }

    /// Records the page the viewer is on. Reaching the last page marks the chapter read.
    /// `keepsPlace`: the chapter only stands in for one further on that isn't in this list.
    /// `tells`: false until a page is turned. Opening a chapter isn't reading, so its server hears nothing of it.
    func record(manga: MangaSummary, chapter: MangaChapter, page: Int, totalPages: Int, keepsPlace: Bool = false, tells: Bool = true) {
        guard totalPages > 0 else { return }
        let clamped = max(0, min(totalPages - 1, page))
        let finished = clamped >= totalPages - 1
        var entry = MangaProgressEntry(id: manga.id, title: manga.title, cover: manga.cover, chapterID: chapter.id,
                                       chapterNumber: chapter.number, chapterLabel: chapter.label, page: clamped,
                                       totalPages: totalPages, updatedAt: Date(timeIntervalSince1970: moment(manga.id) / 1000), completed: finished)
        // One entry per series, where it was read last; what was finished in the other source stays counted.
        let tracking = MangaTracking.shared
        entry.anilistID = tracking.anilistID(manga.id) ?? manga.anilistID
        if !keepsPlace { keep(entry) }
        if finished, readChapters[manga.id]?.contains(chapter.id) != true { logFinished() }
        if finished { setRead(chapter, of: manga, true, push: false) }
        if tells { queuePush(entry) }
    }

    private func keep(_ entry: MangaProgressEntry) {
        let tracking = MangaTracking.shared, series = tracking.series(entry.id)
        for other in history where other.id != entry.id && tracking.series(other.id) == series {
            if let number = other.chapterNumber.flatMap(Double.init) { tracking.noteRead(other.completed ? Int(number) : Int(number) - 1, series: series) }
        }
        history = Array(([entry] + history.filter { $0.id != entry.id && tracking.series($0.id) != series }).prefix(Self.historyLimit))
        saveHistory()
        CloudSync.shared.changedLibrary()
    }

    private func moment(_ mangaID: String) -> Double {
        MangaShelf.shared.moment(mangaID, in: .reading, after: history(ofSeries: MangaTracking.shared.series(mangaID)).map(\.updatedAt).max())
    }

    func removeFromHistory(_ mangaID: String) {
        let tracking = MangaTracking.shared, series = tracking.series(mangaID)
        // First, while its names are still known.
        MangaShelf.shared.changed(mangaID, in: .reading, removed: true, at: moment(mangaID))
        history = history.filter { $0.id != mangaID && tracking.series($0.id) != series }
        saveHistory()
        tracking.forgetCarried(series)
        CloudSync.shared.changedLibrary()
    }

    /// Takes over what the paired iPhone and this Apple TV agreed on. Nothing is sent to servers or lists: the device it
    /// was read on has done that.
    @discardableResult
    func adopt(history newHistory: [MangaProgressEntry], follows newFollows: [MangaSummary], read: [(mangaID: String, chapterID: String)]) -> Bool {
        var isNew = false
        let newHistory = Array(newHistory.sorted { $0.updatedAt > $1.updatedAt }.prefix(Self.historyLimit))
        if newHistory != history {
            isNew = true
            let tracking = MangaTracking.shared, before = Set(history.map { tracking.series($0.id) })
            history = newHistory
            let gone = newHistory.count < Self.historyLimit ? before.subtracting(newHistory.map { tracking.series($0.id) }) : []
            tracking.together { gone.forEach(tracking.forgetCarried) }
            saveHistory()
        }
        let order = newFollows.enumerated().sorted {
            let a = $0.element.followedAt ?? .distantPast, b = $1.element.followedAt ?? .distantPast
            return a == b ? $0.offset < $1.offset : a > b
        }
        let newFollows = Array(order.map(\.element).prefix(Self.followLimit))
        if newFollows != follows {
            isNew = true
            follows = newFollows
            saveFollows()
            NotificationCenter.default.post(name: .harborLibraryChanged, object: nil)
        }
        var marked = false
        for item in read where readChapters[item.mangaID]?.contains(item.chapterID) != true {
            readChapters[item.mangaID, default: []].insert(item.chapterID)
            marked = true
        }
        if marked { saveReadMarks() }
        return isNew
    }

    // MARK: Reading record

    static func dayKey(_ date: Date) -> String {
        let day = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    private func logFinished() {
        var log = AppSettings.shared[.mangaReadingLog]
        log[Self.dayKey(Date()), default: 0] += 1
        if log.count > 120 { log.keys.sorted().prefix(log.count - 120).forEach { log[$0] = nil } }
        AppSettings.shared[.mangaReadingLog] = log
    }

    /// Days in a row with a finished chapter, up to today or yesterday.
    var readingStreak: Int {
        let log = AppSettings.shared[.mangaReadingLog], calendar = Calendar.current
        var day = Date(), count = 0
        func back() { day = calendar.date(byAdding: .day, value: -1, to: day) ?? .distantPast }
        if log[Self.dayKey(day)] == nil { back() }
        while log[Self.dayKey(day)] != nil { count += 1; back() }
        return count
    }

    // MARK: Read marks

    func isRead(_ chapter: MangaChapter, in mangaID: String) -> Bool {
        if readChapters[mangaID]?.contains(chapter.id) == true || chapter.serverRead { return true }
        // Read somewhere else, according to AniList.
        guard let number = chapter.sortNumber, let done = MangaTracking.shared.listProgress(mangaID) else { return false }
        return number <= Double(done)
    }

    /// Whether the mark is this Apple TV's own, so it can be taken back here.
    func isMarkedHere(_ chapter: MangaChapter, in mangaID: String) -> Bool { readChapters[mangaID]?.contains(chapter.id) == true }

    func readCount(in mangaID: String, of chapters: [MangaChapter]) -> Int {
        chapters.reduce(0) { $0 + (isRead($1, in: mangaID) ? 1 : 0) }
    }

    func setRead(_ chapter: MangaChapter, of manga: MangaSummary, _ read: Bool, push: Bool = true) {
        var set = readChapters[manga.id] ?? []
        guard set.contains(chapter.id) != read else { return }
        if read { set.insert(chapter.id) } else { set.remove(chapter.id) }
        readChapters[manga.id] = set.isEmpty ? nil : set
        saveReadMarks()
        if let number = chapter.sortNumber {
            changeRuns(of: manga.id) { if read { $0.add(number) } else { $0.take(number) } }
        }
        // Servers and lists only ever learn "read": un-reading stays local so another device's finished chapter survives.
        guard read else { return }
        MangaTracking.shared.finished(chapter, of: manga)
        if push { Task { await MangaCatalog.pushProgress(chapter: chapter.id, page: 0, totalPages: 0, completed: true) } }
    }

    /// Marks every chapter up to and including `chapter` (in reading order) as read.
    func markRead(through chapter: MangaChapter, of chapters: [MangaChapter], in manga: MangaSummary) {
        guard let end = chapters.firstIndex(where: { $0.id == chapter.id }) else { return }
        var set = readChapters[manga.id] ?? []
        for item in chapters[...end] where set.insert(item.id).inserted && !item.serverRead {
            let id = item.id
            Task { await MangaCatalog.pushProgress(chapter: id, page: 0, totalPages: 0, completed: true) }
        }
        readChapters[manga.id] = set
        saveReadMarks()
        knows(chapters, in: manga.id)
        MangaTracking.shared.finished(chapter, of: manga)
    }

    /// The chapters of a series are at hand: gives back marks that were lost, and renews the short copy.
    func knows(_ chapters: [MangaChapter], in mangaID: String) {
        guard !chapters.isEmpty else { return }
        let kept = AppSettings.shared[.mangaReadRuns][mangaID]
        if let kept, kept.lost == true {
            let back = chapters.filter { $0.sortNumber.map(kept.has) ?? false }.map(\.id)
            readChapters[mangaID, default: []].formUnion(back)
            saveReadMarks()
        }
        guard let read = readChapters[mangaID], !read.isEmpty else {
            if let kept, kept.lost != true { changeRuns(of: mangaID) { $0.runs = [] } }
            return
        }
        let new = MangaReadRuns(read: read, of: chapters)
        guard !new.runs.isEmpty, new.runs != kept?.runs || kept?.lost == true else { return }
        changeRuns(of: mangaID) { $0 = new }
    }

    private static let keptRuns = 300

    private func changeRuns(of mangaID: String, _ change: (inout MangaReadRuns) -> Void) {
        var all = AppSettings.shared[.mangaReadRuns]
        var one = all[mangaID] ?? MangaReadRuns(read: [], of: [])
        change(&one)
        one.changed = Date().timeIntervalSince1970.rounded()
        all[mangaID] = one.runs.isEmpty ? nil : one
        if all.count > Self.keptRuns, let oldest = all.min(by: { $0.value.changed < $1.value.changed })?.key { all[oldest] = nil }
        AppSettings.shared[.mangaReadRuns] = all
    }

    private func saveReadMarks() {
        readWrite?.cancel()
        let file = readFile
        let snapshot = readChapters.mapValues(Array.init)
        readWrite = Task.detached(priority: .utility) {
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { DiskCache.data.save(file, snapshot) }
        }
    }

    // MARK: Resume

    /// What a "Start / Continue" button opens.
    struct Resume {
        var chapter: MangaChapter
        var page = 0
        var title: String
        /// Chapters the source lacks between the last one read and this one.
        var gap: String?
    }

    /// The chapter in progress, the one after a finished chapter (here, in another source or on AniList, whichever is
    /// further), else the first unread one, else the first. `chapters` are in reading order.
    func resumePoint(for mangaID: String, in chapters: [MangaChapter]) -> Resume? {
        guard let first = chapters.first, let last = chapters.last else { return nil }
        func next(_ chapter: MangaChapter, after done: Double?) -> Resume {
            let gap = chapter.gap(after: done)
            return Resume(chapter: chapter, title: (gap == nil ? "Continue · " : "Skip to ") + chapter.shortLabel, gap: gap)
        }
        let entry = progress(for: mangaID), elsewhere = MangaTracking.shared.listProgress(mangaID).map(Double.init)
        // Read further elsewhere: pick up after the last chapter read anywhere.
        if let elsewhere, elsewhere > entry?.chapterNumber.flatMap(Double.init) ?? 0 {
            if let chapter = chapters.first(where: { ($0.sortNumber ?? 0) > elsewhere }) { return next(chapter, after: elsewhere) }
            return Resume(chapter: last, title: "Read \(last.shortLabel) again")
        }
        if let entry, let (index, isSame) = MangaPlaces.chapter(of: entry, in: chapters) {
            let chapter = chapters[index]
            // Another chapter language without this one: the next it has, else its last.
            if !isSame {
                let number = entry.chapterNumber.flatMap(Double.init) ?? 0
                guard (chapter.sortNumber ?? 0) > number else { return Resume(chapter: chapter, title: "Read \(chapter.shortLabel) again") }
                return next(chapter, after: entry.completed ? number : number - 1)
            }
            if !entry.completed {
                let there = heard(chapter), pages = chapter.pages > 0 ? chapter.pages : entry.totalPages
                if MangaPlaces.isFinished(there, after: entry.page, of: pages) {
                    return chapters[index...].firstIndex { !isRead($0, in: mangaID) }.map { next(chapters[$0], after: chapters[max(index, $0 - 1)].sortNumber) }
                        ?? Resume(chapter: chapter, title: "Read \(chapter.shortLabel) again")
                }
                let page = MangaPlaces.page(here: entry.page, in: there, of: pages)
                return Resume(chapter: chapter, page: page,
                              title: "Continue · \(chapter.shortLabel)" + (page > 0 ? " · page \(page + 1)" : ""))
            }
            return index + 1 < chapters.count ? next(chapters[index + 1], after: chapter.sortNumber)
                : Resume(chapter: chapter, title: "Read \(chapter.shortLabel) again")
        }
        if let chapter = chapters.first(where: { !isRead($0, in: mangaID) }) {
            let page = chapter.serverPage ?? 0
            let started = chapter.id != first.id || page > 0
            return Resume(chapter: chapter, page: chapter.pages > 0 ? min(page, chapter.pages - 1) : page,
                          title: (started ? "Continue · " : "Start ") + chapter.shortLabel)
        }
        return Resume(chapter: first, title: "Read again")
    }

    // MARK: Server write-back

    /// A chapter with what its server says of it, or what this Apple TV told that server since.
    func heard(_ chapter: MangaChapter) -> MangaChapter {
        guard chapter.serverRead || chapter.serverPage != nil, let told = told[chapter.id] else { return chapter }
        var chapter = chapter
        chapter.serverRead = false
        chapter.serverPage = told.page
        return chapter
    }

    /// A list was read from its server, asked for at `start`. A place that was still on its way then is newer than the answer.
    func heardAnew(_ chapters: [MangaChapter], since start: Date) {
        guard !told.isEmpty else { return }
        for id in chapters.map(\.id) where pendingPushes[id] == nil && sending[id] == nil {
            if let at = told[id]?.at, at < start { told[id] = nil }
        }
    }

    private func push(_ entry: MangaProgressEntry) async {
        let id = entry.chapterID
        sending[id, default: 0] += 1
        await MangaCatalog.pushProgress(chapter: id, page: entry.page, totalPages: entry.totalPages, completed: entry.completed)
        sending[id] = sending[id].flatMap { $0 > 1 ? $0 - 1 : nil }
        told[id]?.at = Date()
    }

    private func queuePush(_ entry: MangaProgressEntry) {
        told[entry.chapterID] = (entry.completed ? 0 : entry.page, Date())
        pendingPushes[entry.chapterID]?.task.cancel()
        let task = Task { [weak self] in
            try? await Task.sleep(for: Self.pushDelay)
            guard !Task.isCancelled else { return }
            self?.pendingPushes[entry.chapterID] = nil
            await self?.push(entry)
        }
        pendingPushes[entry.chapterID] = (entry, task)
    }

    /// Sends any debounced progress now (the reader calls this when it closes).
    func flush() {
        let pending = pendingPushes
        pendingPushes.removeAll()
        for (_, item) in pending {
            item.task.cancel()
            let entry = item.entry
            Task { await push(entry) }
        }
    }
}
