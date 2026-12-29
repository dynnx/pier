import SwiftUI

/// "Your year", worked out on this phone from the watch history Harbor already keeps for this profile.
/// Harbor only saves where you stopped, not how long you watched, so the hours are an estimate:
/// films finished this year count as 105 minutes, episodes as 42, plus the resume points of this year. As on the computer only
/// what was watched in the year counts, not what was marked or watched before it. Nothing is sent anywhere.
struct YearReview {
    var year: Int
    var titles = 0
    var movies = 0
    var shows = 0
    var episodes = 0
    var hours = 0.0
    var top: [(name: String, hours: Double)] = []
    var busiestMonth: String?
    var chaptersRead = 0
    var teams: [String] = []
    var isEmpty: Bool { titles == 0 }

    @MainActor static func make(year: Int) -> YearReview {
        var r = YearReview(year: year)
        let calendar = Calendar.current
        var perMonth: [Int: Double] = [:]
        var rows: [(String, Double)] = []
        for e in LibraryStore.shared.entries.values {
            func isThen(_ date: Date) -> Bool { calendar.component(.year, from: date) == year }
            let finished = LibraryStore.shared.finishedTimes(e).values.filter(isThen), each = e.type == "movie" ? 105.0 : 42.0
            let parts = finished.map { ($0, each) } + e.positions.values.filter { !$0.upNext && isThen($0.updatedAt) }.map { ($0.updatedAt, $0.position / 60) }
            let hours = parts.reduce(0) { $0 + $1.1 } / 60
            guard hours > 0 else { continue }
            r.titles += 1
            r.hours += hours
            if e.type == "movie" { r.movies += 1 } else { r.shows += 1; r.episodes += finished.count }
            rows.append((e.name, hours))
            for (date, minutes) in parts { perMonth[calendar.component(.month, from: date), default: 0] += minutes }
        }
        r.top = rows.sorted { $0.1 > $1.1 }.prefix(5).map { (name: $0.0, hours: $0.1) }
        if let m = perMonth.max(by: { $0.value < $1.value })?.key { r.busiestMonth = calendar.monthSymbols[m - 1] }
        r.chaptersRead = MangaStore.shared.readChapters.values.reduce(0) { $0 + $1.count }
        r.teams = SportsFavoritesStore.shared.teams.prefix(4).map(\.name)
        return r
    }
}

struct YearInReviewView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var review = YearReview.make(year: Calendar.current.component(.year, from: Date()))

    var body: some View {
        Form {
            if review.isEmpty {
                Section { Text("Nothing watched yet this year. Watch something and it shows up here.").foregroundStyle(Color.inkMuted) }
                    .harborRows()
            } else {
                Section {
                    row("About", String(format: review.hours >= 10 ? "%.0f hours" : "%.1f hours", review.hours), "clock.fill")
                    row("Movies", "\(review.movies)", "film.fill")
                    row("Shows", "\(review.shows) (\(review.episodes) \(review.episodes == 1 ? "episode" : "episodes"))", "play.rectangle.fill")
                    if let m = review.busiestMonth { row("Busiest month", m, "calendar") }
                } header: {
                    SettingsHeader("Watching")
                }
                .harborRows()
                Section {
                    ForEach(Array(review.top.enumerated()), id: \.offset) { i, t in
                        row("\(i + 1). \(t.name)", String(format: "%.1f h", t.hours), i == 0 ? "trophy.fill" : "film.stack")
                    }
                } header: {
                    SettingsHeader("Most watched")
                }
                .harborRows()
            }
            if review.chaptersRead > 0 || !review.teams.isEmpty {
                Section {
                    if review.chaptersRead > 0 { row("Manga chapters read", "\(review.chaptersRead) (all time)", "book.fill") }
                    if !review.teams.isEmpty { row("Your teams", review.teams.joined(separator: ", "), "sportscourt.fill") }
                } header: {
                    SettingsHeader("Also")
                }
                .harborRows()
            }
            Section { EmptyView() } footer: {
                Text("Worked out only from what this \(CastHere.name) has saved; nothing leaves it. Hours are an estimate because Pier keeps where you stopped, not how long you watched.")
            }
        }
        .formStyle(.grouped)
        .harborList()
        .navigationTitle("Your \(String(review.year))")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ title: String, _ value: String, _ symbol: String) -> some View {
        SettingsRowStack {
            if Studio.wins(.settings) {
                SettingsStudioSymbol(symbol: symbol)
            } else {
                SettingsIcon(symbol: symbol)
            }
            WholeWords.rowName(title).foregroundStyle(Color.ink).modifier(UsualLines(1))
            Spacer(minLength: 8)
            Text(value).font(Studio.wins(.settings) ? .studio(Studio.bodySize) : nil).foregroundStyle(Color.inkMuted).multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
        }
    }
}
