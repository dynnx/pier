import Foundation
import Observation

/// What the radio page shows of the directory: the most played stations that fit what was asked for.
@Observable @MainActor
final class RadioModel {
    typealias Search = StationDirectory.Search

    var typed = "" { didSet { if typed != oldValue { reload(after: 0.35) } } }
    var country = "" { didSet { if country != oldValue { reload() } } }
    var language = "" { didSet { if language != oldValue { reload() } } }
    var kind = "" { didSet { if kind != oldValue { reload() } } }

    private(set) var stations: [Station] = []
    private(set) var hasMore = false
    private(set) var isLoading = false
    private(set) var error: String?
    private(set) var moreFailed = false
    private(set) var countries: [StationDirectory.Choice] = []
    private(set) var languages: [StationDirectory.Choice] = []
    private(set) var choicesFailed = false

    @ObservationIgnored private let directory: StationDirectory
    @ObservationIgnored private let isChild: () -> Bool
    @ObservationIgnored private var page = 0
    @ObservationIgnored private var task: Task<Void, Never>?
    /// A child's list is what is left of the directory's, so a page of it can be nearly empty.
    static let enough = 12, pagesForAChild = 4

    init(directory: StationDirectory = .shared, isChild: @escaping () -> Bool) { self.directory = directory; self.isChild = isChild }

    var search: Search { Search(name: typed.trimmingCharacters(in: .whitespacesAndNewlines), country: country, language: language, kind: kind) }
    /// Nothing asked for: the favorites and what was played last have their place.
    var isPlain: Bool { search.isEmpty }
    var countryTitle: String { country.isEmpty ? "All countries" : countries.first { $0.id == country }?.title ?? country }
    var languageTitle: String { language.isEmpty ? "All languages" : languages.first { $0.id == language }?.title ?? language.capitalized }
    var title: String { isPlain ? "Popular" : "Stations" }

    func clear() {
        task?.cancel()
        (typed, country, language, kind) = ("", "", "", "")
        reload()
    }

    func start() { if stations.isEmpty, !isLoading { reload() } }

    func reload(after wait: Double = 0) {
        task?.cancel()
        let search = search
        isLoading = true
        error = nil; moreFailed = false
        task = Task { [weak self] in
            if wait > 0 { do { try await Task.sleep(for: .seconds(wait)) } catch { return } }
            await self?.fill(search, from: 0, into: [])
        }
    }
    func loadMore() {
        guard hasMore, !isLoading else { return }
        let search = search, from = page + 1, held = stations
        isLoading = true
        moreFailed = false
        task = Task { [weak self] in await self?.fill(search, from: from, into: held) }
    }
    /// For the tests, and for pulling the page down.
    func settled() async { while isLoading, let task { await task.value; if task.isCancelled { await Task.yield() } } }

    private func fill(_ search: Search, from first: Int, into held: [Station]) async {
        var list = held, at = first
        do {
            while true {
                let answer = try await directory.search(search, page: at)
                guard !Task.isCancelled, search == self.search else { return }
                let child = isChild(), had = Set(list.map(\.id))
                list += answer.stations.filter { !had.contains($0.id) && (!child || $0.suitsChild) }
                if answer.more, child, list.count - held.count < Self.enough, at - first + 1 < Self.pagesForAChild { at += 1; continue }
                (stations, hasMore, page, isLoading) = (list, answer.more, at, false)
                return
            }
        } catch {
            guard !Task.isCancelled, search == self.search else { return }
            isLoading = false
            if first == 0 { stations = []; hasMore = false; self.error = StationDirectory.Down().errorDescription } else { moreFailed = true }
        }
    }

    func loadChoices() async {
        guard countries.isEmpty || languages.isEmpty else { return }
        choicesFailed = false
        do {
            async let c = directory.countries(), l = directory.languages()
            (countries, languages) = try await (c, l)
        } catch { choicesFailed = countries.isEmpty || languages.isEmpty }
    }

    static func matches(_ choices: [StationDirectory.Choice], _ find: String) -> [StationDirectory.Choice] {
        func plain(_ s: String) -> String { s.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: .current) }
        let find = plain(find.trimmingCharacters(in: .whitespaces))
        guard !find.isEmpty else { return choices }
        return choices.filter { plain($0.title).contains(find) || plain($0.id).contains(find) }
    }
}
