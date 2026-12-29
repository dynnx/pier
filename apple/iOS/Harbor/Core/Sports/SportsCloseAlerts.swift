import Foundation
import Observation
import UserNotifications

/// "Tell me when a game is close": one notification a game, late in a followed team's tight one. Local notifications only.
@MainActor
@Observable
final class SportsCloseAlerts {
    static let shared = SportsCloseAlerts()
    private static let keep = 2 * 86400.0

    private(set) var isOn: Bool { didSet { d.set(isOn, forKey: "sports.closeGames") } }
    private(set) var denied = false
    /// When each game was announced, by `SportsGame.uid`.
    @ObservationIgnored private var told: [String: Double] { didSet { d.set(told, forKey: "sports.closeGames.told") } }
    /// The last look at the followed teams' leagues, so a tapped alert finds its game.
    @ObservationIgnored private var games: [SportsGame] = []
    @ObservationIgnored private var updating: Task<Void, Never>?
    @ObservationIgnored private let d = UserDefaults.standard

    private init() {
        isOn = d.bool(forKey: "sports.closeGames")
        let since = Date().timeIntervalSince1970 - Self.keep
        told = (d.dictionary(forKey: "sports.closeGames.told") as? [String: Double] ?? [:]).filter { $0.value > since }
    }

    func set(_ on: Bool) async {
        if on {
            let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            denied = !ok
            guard ok else { return }
        }
        adopt(on)
        if on { SportsLiveAlerts.shared.scheduleBackground() }
    }
    /// Switched on a linked device. Whether this phone may show alerts was asked here or not at all.
    func adopt(_ on: Bool) {
        guard isOn != on else { return }
        isOn = on
        if on { keepUpdated() } else { stop() }
    }

    func tell(_ games: [SportsGame]) async {
        guard isOn else { return }
        let favorites = SportsFavoritesStore.shared
        for game in SportsCloseGame.due(games, told: told, follows: favorites.involvesFollowedTeam) {
            // Noted first: two looks at once must not both tell.
            told[game.uid] = Date().timeIntervalSince1970
            let words = SportsCloseGame.words(game, hidden: SportsSettings.shared.hidesScores)
            let content = UNMutableNotificationContent()
            content.title = words.title
            content.body = words.body
            content.sound = .default
            content.threadIdentifier = "harbor.sports"
            content.userInfo = ["game": game.uid]
            // Not "harbor.sports.": the reminders clear that prefix.
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "harbor.close-game.\(game.uid)", content: content, trigger: nil))
        }
    }

    /// Asks for the scores of the followed teams' leagues only.
    func check() async {
        guard isOn else { return }
        await look()
        await tell(games)
    }
    private func look() async {
        let keys = Set(SportsFavoritesStore.shared.teams.map(\.leagueKey))
        let leagues = SportsFavoritesStore.shared.leagues.filter { keys.contains($0.key) }
        guard !leagues.isEmpty else { games = []; return }
        let now = Date()
        var asked: [String: [SportsLeague]] = [:], found: [SportsGame] = [], seen = Set<String>()
        for league in leagues { for stamp in SportsFeedDays.playing(now, isScheduleOnly: league.isScheduleOnly) { asked[stamp, default: []].append(league) } }
        for stamp in asked.keys.sorted(by: >) { found += await SportsESPNClient.shared.board(asked[stamp] ?? [], dates: stamp).games.filter { seen.insert($0.uid).inserted } }
        games = found.filter(SportsFavoritesStore.shared.involvesFollowedTeam)
    }

    func game(_ uid: String) async -> SportsGame? {
        if let game = games.first(where: { $0.uid == uid }) ?? SportsBoardStore.shared.game(uid: uid) { return game }
        await look()
        return games.first { $0.uid == uid }
    }

    /// While Pier is in front: every minute during a game, otherwise every ten.
    func keepUpdated() {
        updating?.cancel()
        guard isOn else { return }
        updating = Task {
            while !Task.isCancelled, isOn {
                await check()
                let soon = Date().addingTimeInterval(600)
                let busy = games.contains { $0.isLive || ($0.state == .pre && $0.start.map { $0 < soon } ?? false) }
                try? await Task.sleep(for: .seconds(busy ? 60 : 600))
            }
        }
    }
    func stop() { updating?.cancel(); updating = nil }
}
