import SwiftUI
import UIKit
import WidgetKit

// "Next game": the soonest game of any team followed in Harbor, with a countdown, or the score while it's on.

struct NextGameEntry: TimelineEntry {
    struct Side {
        var name: String
        var abbr: String
        var color: String
        var logo: UIImage?
        var score: String
    }

    let date: Date
    var start: Date?
    var league: String = ""
    /// "pre", "in" or "post".
    var state: String = "pre"
    var detail: String = ""
    var home: Side?
    var away: Side?
    /// The followed team's side: true when it plays at home.
    var followedIsHome = true
    var problem: Problem?
    /// When a kept game was last checked; nil for a fresh one.
    var asOf: Date?

    enum Problem { case noTeams, noGames, offline }

    var followed: Side? { followedIsHome ? home : away }
    var opponent: Side? { followedIsHome ? away : home }

    static let sample = NextGameEntry(date: .now, start: .now.addingTimeInterval(2 * 86400 + 3 * 3600), league: "NFL",
                                      home: .init(name: "Green Bay Packers", abbr: "GB", color: "204e32", logo: nil, score: ""),
                                      away: .init(name: "Miami Dolphins", abbr: "MIA", color: "008e97", logo: nil, score: ""))
}

struct NextGameProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextGameEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (NextGameEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await Self.load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NextGameEntry>) -> Void) {
        Task {
            let entry = await Self.load()
            // Every few minutes while it's on, at kick-off when it's close, else twice an hour; iOS may stretch these.
            let next: Date
            if entry.state == "in" { next = .now.addingTimeInterval(5 * 60) }
            else if let start = entry.start, start.timeIntervalSinceNow < 30 * 60, start > .now { next = start.addingTimeInterval(60) }
            else { next = .now.addingTimeInterval(30 * 60) }
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }

    /// The followed teams' schedules, soonest unfinished game first.
    static func load() async -> NextGameEntry {
        guard let teams = SportsWidgetVault.load(), !teams.isEmpty else { return NextGameEntry(date: .now, problem: .noTeams) }
        var best: (team: SportsWidgetTeam, event: [String: Any], start: Date)?
        var reached = false
        var unreached = Set<String>()
        await withTaskGroup(of: (SportsWidgetTeam, [[String: Any]]?).self) { group in
            for team in teams.prefix(8) {
                group.addTask { (team, await SportsWidgetSchedule.load(team)) }
            }
            for await (team, events) in group {
                guard let events else { unreached.insert(KeptGame.key(team)); continue }
                reached = true
                for event in events {
                    guard let start = (event["date"] as? String).flatMap(SportsWidgetDates.parse) else { continue }
                    let state = status(event)["state"] as? String ?? "pre"
                    // A finished game drops off; one under way stays until it ends.
                    guard state == "in" || (state == "pre" && start > .now.addingTimeInterval(-6 * 3600)) else { continue }
                    if best == nil || start < best!.start || (state == "in" && status(best!.event)["state"] as? String != "in") {
                        best = (team, event, start)
                    }
                }
            }
        }
        // A team that couldn't be asked keeps the game it had, unless another team's comes first.
        if let kept = KeptGame.load(), kept.canShow(among: teams, unreached: unreached), best.map({ kept.start < $0.start }) ?? true {
            return kept.entry
        }
        guard reached else { return NextGameEntry(date: .now, problem: .offline) }
        guard let best else { return NextGameEntry(date: .now, problem: .noGames) }
        let competition = (best.event["competitions"] as? [[String: Any]])?.first ?? [:]
        var entry = NextGameEntry(date: .now, start: best.start, league: best.team.league)
        let st = status(best.event)
        entry.state = st["state"] as? String ?? "pre"
        entry.detail = st["shortDetail"] as? String ?? ""
        for side in competition["competitors"] as? [[String: Any]] ?? [] {
            let team = side["team"] as? [String: Any] ?? [:]
            let logo = ((team["logos"] as? [[String: Any]])?.first?["href"] as? String) ?? (team["logo"] as? String) ?? ""
            let score = (side["score"] as? [String: Any])?["displayValue"] as? String ?? (side["score"] as? String) ?? ""
            let made = NextGameEntry.Side(name: team["displayName"] as? String ?? "", abbr: team["abbreviation"] as? String ?? "",
                                          color: team["color"] as? String ?? "", logo: await image(logo), score: score)
            if side["homeAway"] as? String == "home" {
                entry.home = made
                entry.followedIsHome = (team["id"] as? String) == best.team.id
            } else {
                entry.away = made
            }
        }
        KeptGame(entry, team: best.team)?.save()
        return entry
    }

    private static func status(_ event: [String: Any]) -> [String: Any] {
        let competition = (event["competitions"] as? [[String: Any]])?.first
        return ((competition?["status"] as? [String: Any])?["type"] as? [String: Any]) ?? [:]
    }

    /// Small logos, since a widget has little memory to spare: ESPN's resizer, else the full-size file.
    private static func image(_ address: String) async -> UIImage? {
        guard !address.isEmpty, let full = URL(string: address) else { return nil }
        var candidates = [full]
        if let path = full.path.removingPercentEncoding, full.host?.hasSuffix("espncdn.com") == true,
           let small = URL(string: "https://a.espncdn.com/combiner/i?img=\(path)&w=120&h=120") {
            candidates.insert(small, at: 0)
        }
        for url in candidates {
            guard let (data, response) = try? await URLSession.shared.data(from: url),
                  (response as? HTTPURLResponse)?.statusCode == 200, let image = UIImage(data: data) else { continue }
            return image.preparingThumbnail(of: CGSize(width: 120, height: 120)) ?? image
        }
        return nil
    }
}

/// The last game the widget showed, for when the scores service can't be reached.
struct KeptGame: Codable {
    struct Side: Codable { var name, abbr, color, score: String; var logo: Data? }

    var team: String
    var start: Date
    var league, state, detail: String
    var home, away: Side?
    var followedIsHome: Bool
    var savedAt = Date.now

    private static let slot = "nextGame.kept"
    static func key(_ team: SportsWidgetTeam) -> String { "\(team.path)/\(team.id)" }

    init?(_ entry: NextGameEntry, team: SportsWidgetTeam) {
        guard let start = entry.start else { return nil }
        func side(_ s: NextGameEntry.Side?) -> Side? { s.map { Side(name: $0.name, abbr: $0.abbr, color: $0.color, score: $0.score, logo: $0.logo?.pngData()) } }
        self.team = Self.key(team); self.start = start
        league = entry.league; state = entry.state; detail = entry.detail
        home = side(entry.home); away = side(entry.away); followedIsHome = entry.followedIsHome
    }

    /// Still followed, its team not answered for, and the game not long over.
    func canShow(among teams: [SportsWidgetTeam], unreached: Set<String>, now: Date = .now) -> Bool {
        unreached.contains(team) && teams.contains { Self.key($0) == team } && start > now.addingTimeInterval(-6 * 3600)
    }

    var entry: NextGameEntry {
        func side(_ s: Side?) -> NextGameEntry.Side? { s.map { .init(name: $0.name, abbr: $0.abbr, color: $0.color, logo: $0.logo.flatMap(UIImage.init(data:)), score: $0.score) } }
        return NextGameEntry(date: .now, start: start, league: league, state: state, detail: detail, home: side(home), away: side(away),
                             followedIsHome: followedIsHome, asOf: savedAt)
    }

    static func load() -> KeptGame? { UserDefaults.standard.data(forKey: slot).flatMap { try? JSONDecoder().decode(KeptGame.self, from: $0) } }
    func save() { if let data = try? JSONEncoder().encode(self) { UserDefaults.standard.set(data, forKey: Self.slot) } }
}

struct SportsNextGameWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "HarborNextGame", provider: NextGameProvider()) { entry in
            NextGameView(entry: entry)
        }
        .configurationDisplayName("Next game")
        .description("The next game of the teams you follow in Pier, with a countdown and the live score.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

struct NextGameView: View {
    let entry: NextGameEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        Group {
            if let problem = entry.problem {
                message(problem)
            } else {
                switch family {
                case .accessoryInline: inline
                case .accessoryRectangular: rectangular
                case .systemMedium: medium
                default: small
                }
            }
        }
        .containerBackground(for: .widget) {
            LinearGradient(colors: [WidgetPalette.team(entry.followed?.color ?? "").opacity(0.35), WidgetPalette.canvas],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
        .widgetURL(URL(string: "harbor://sports"))
    }

    private func message(_ problem: NextGameEntry.Problem) -> some View {
        let text = switch problem {
        case .noTeams: "Follow a team in Pier's Sports tab to see its next game here."
        case .noGames: "No games coming up for the teams you follow."
        case .offline: "Can't reach the scores service right now."
        }
        return VStack(alignment: .leading, spacing: 6) {
            Image(systemName: "sportscourt.fill").foregroundStyle(WidgetPalette.gold)
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(WidgetPalette.ink)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var isLive: Bool { entry.state == "in" }
    /// The clock of a live game, or when a kept score was last checked.
    private var liveLine: String { entry.asOf.map { "As of " + $0.formatted(date: .omitted, time: .shortened) } ?? entry.detail }

    @ViewBuilder
    private func logo(_ side: NextGameEntry.Side?, size: CGFloat) -> some View {
        if let image = side?.logo {
            Image(uiImage: image).resizable().scaledToFit().frame(width: size, height: size)
        } else {
            TeamBadge(abbr: side?.abbr ?? "?", color: side?.color ?? "", size: size)
        }
    }

    /// "Sat 1:00 PM" for this week, "Dec 28" after.
    private func when(_ date: Date) -> String {
        date.timeIntervalSinceNow < 6 * 86400
            ? date.formatted(.dateTime.weekday(.abbreviated).hour().minute())
            : date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }

    private var status: some View {
        Group {
            if isLive {
                HStack(spacing: 4) {
                    if entry.asOf == nil { Circle().fill(WidgetPalette.live).frame(width: 6, height: 6) }
                    Text(liveLine).lineLimit(1)
                }
                .foregroundStyle(entry.asOf == nil ? WidgetPalette.live : WidgetPalette.muted)
            } else if let start = entry.start {
                if start > .now {
                    Text(start, style: .relative).foregroundStyle(WidgetPalette.gold)
                } else {
                    Text(entry.asOf == nil ? "Starting" : "Score not in yet").foregroundStyle(WidgetPalette.gold)
                }
            }
        }
        .font(.system(size: 13, weight: .semibold))
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: -8) {
                logo(entry.followed, size: 40)
                logo(entry.opponent, size: 40)
            }
            Spacer(minLength: 0)
            Text(entry.followedIsHome ? "vs \(entry.opponent?.abbr ?? "")" : "@ \(entry.opponent?.abbr ?? "")")
                .font(.system(size: 17, weight: .bold)).foregroundStyle(WidgetPalette.ink)
            if isLive {
                Text("\(entry.followed?.score ?? "")–\(entry.opponent?.score ?? "")").font(.system(size: 22, weight: .heavy, design: .rounded)).foregroundStyle(WidgetPalette.ink)
            } else if let start = entry.start {
                Text(when(start)).font(.system(size: 12.5)).foregroundStyle(WidgetPalette.muted)
            }
            status
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var medium: some View {
        HStack(spacing: 12) {
            side(entry.away)
            VStack(spacing: 4) {
                Text(entry.league).font(.system(size: 11, weight: .bold)).foregroundStyle(WidgetPalette.muted)
                if isLive {
                    Text("\(entry.away?.score ?? "") – \(entry.home?.score ?? "")").font(.system(size: 28, weight: .heavy, design: .rounded)).foregroundStyle(WidgetPalette.ink)
                } else if let start = entry.start {
                    Text(when(start)).font(.system(size: 14, weight: .semibold)).foregroundStyle(WidgetPalette.ink).multilineTextAlignment(.center)
                }
                status.multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            side(entry.home)
        }
    }

    private func side(_ s: NextGameEntry.Side?) -> some View {
        VStack(spacing: 6) {
            logo(s, size: 52)
            Text(s?.abbr ?? "").font(.system(size: 14, weight: .bold)).foregroundStyle(WidgetPalette.ink)
        }
        .frame(width: 80)
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(entry.away?.abbr ?? "") @ \(entry.home?.abbr ?? "")").font(.system(size: 15, weight: .bold))
            if isLive {
                Text("\(entry.away?.score ?? "")–\(entry.home?.score ?? "") · \(liveLine)").font(.system(size: 13))
            } else if let start = entry.start {
                Text(when(start)).font(.system(size: 13))
                if start > .now { Text(start, style: .relative).font(.system(size: 13)) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var inline: some View {
        Group {
            if isLive {
                Text("\(entry.away?.abbr ?? "") \(entry.away?.score ?? "")–\(entry.home?.score ?? "") \(entry.home?.abbr ?? "")")
            } else if let start = entry.start {
                Text("\(entry.followed?.abbr ?? "") \(entry.followedIsHome ? "vs" : "@") \(entry.opponent?.abbr ?? "") · \(when(start))")
            }
        }
    }
}
