import ActivityKit
import Foundation
import Observation
import WidgetKit

/// A followed game's score on the lock screen. With no push server behind Harbor, the score moves while Harbor is
/// open (or playing in the background) and when iOS gives it background time; otherwise it can fall behind, and the
/// lock screen then says so.
@MainActor
@Observable
final class SportsLiveActivities {
    static let shared = SportsLiveActivities()

    private(set) var running: Set<String> = []
    /// Games whose score comes later, and when.
    private(set) var waiting: [String: Date] = [:]
    private(set) var failure: String?

    private init() { sync() }

    var enabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    /// Teams games only, from the day before until it ends.
    func offers(_ game: SportsGame) -> Bool {
        guard !game.isFieldEvent, game.state != .post, game.leagueDef != nil, !game.home.name.isEmpty, !game.away.name.isEmpty else { return false }
        return game.isLive || (game.start.map { $0.timeIntervalSinceNow < 24 * 3600 } ?? false)
    }

    func isOn(_ game: SportsGame) -> Bool { running.contains(game.uid) }

    /// On the lock screen now.
    private var shown: [Activity<SportsGameAttributes>] { Activity<SportsGameAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale } }
    /// To come, at the time given when it was asked for.
    private var pending: [Activity<SportsGameAttributes>] { Activity<SportsGameAttributes>.activities.filter { $0.activityState == .pending } }

    private func sync() {
        running = Set((shown + pending).map(\.attributes.gameUID))
        waiting = Dictionary(pending.compactMap { a in a.content.state.start.map { (a.attributes.gameUID, $0.addingTimeInterval(-Self.ahead)) } }, uniquingKeysWith: { a, _ in a })
    }

    nonisolated private static let ahead: TimeInterval = 3600
    /// iOS takes a score off the lock screen eight hours after it went up, so one asked for in the morning waits until an
    /// hour before the start. Nil: put it up now.
    nonisolated static func begins(start: Date?, now: Date = Date()) -> Date? {
        guard let start, start.timeIntervalSince(now) > 3 * 3600 else { return nil }
        return start.addingTimeInterval(-ahead)
    }

    func toggle(_ game: SportsGame) async {
        let mine = Activity<SportsGameAttributes>.activities.filter { $0.attributes.gameUID == game.uid }
        let isOn = (shown + pending).contains { $0.attributes.gameUID == game.uid }
        // One that iOS has ended is still in the list; it is no reason not to put up a new one.
        for activity in mine { await activity.end(nil, dismissalPolicy: .immediate) }
        if isOn { return sync() }
        guard let def = game.leagueDef else { return }
        let attributes = SportsGameAttributes(
            gameUID: game.uid, eventID: game.id, path: def.path, league: def.name,
            home: .init(name: game.home.name, abbr: game.home.shortName, color: game.home.color),
            away: .init(name: game.away.name, abbr: game.away.shortName, color: game.away.color))
        do {
            try put(attributes, state(of: game))
            failure = nil
            keepUpdated()
            Haptics.success()
        } catch {
            failure = enabled ? error.plainWords : "Live Activities are off for Pier. You can allow them in the Settings app."
        }
        sync()
    }

    /// Puts a score up now, or an hour before the start when that is hours away.
    private func put(_ attributes: SportsGameAttributes, _ state: SportsGameAttributes.ContentState) throws {
        if state.state == "pre", let begins = Self.begins(start: state.start) {
            let alert = AlertConfiguration(title: "\(attributes.away.name) and \(attributes.home.name)", body: "The game starts in an hour.", sound: .default)
            _ = try Activity.request(attributes: attributes, content: content(state, from: begins), pushType: nil, style: .standard,
                                     alertConfiguration: alert, start: begins)
        } else {
            _ = try Activity.request(attributes: attributes, content: content(state), pushType: nil)
        }
    }

    enum Wait { case keep, drop, anew }
    /// What to do with a score that waits, now that the feed says this. A game that is called off counts as over there.
    nonisolated static func wait(for start: Date?, feed state: String, start new: Date?) -> Wait {
        if state == "post" { return .drop }
        if state == "in" { return .anew }
        guard let start, let new else { return .keep }
        return abs(new.timeIntervalSince(start)) < 60 ? .keep : .anew
    }

    @ObservationIgnored private var replaced: Set<String> = []
    /// iOS can't move a waiting score or its alert, so it is asked for anew. It may refuse that while Pier isn't open; the
    /// old one then stays until the next look.
    private func recheck(_ activity: Activity<SportsGameAttributes>, _ fresh: SportsGameAttributes.ContentState) async {
        switch Self.wait(for: activity.content.state.start, feed: fresh.state, start: fresh.start) {
        case .keep: return
        case .drop: await activity.end(nil, dismissalPolicy: .immediate)
        case .anew:
            guard replaced.insert(activity.id).inserted else { return }
            guard (try? put(activity.attributes, fresh)) != nil else { replaced.remove(activity.id); return }
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// For the game's page, while its score waits.
    func note(_ game: SportsGame) -> String? {
        waiting[game.uid].map { "The score goes on your Lock Screen at \($0.formatted(date: .omitted, time: .shortened)), an hour before the start." }
    }

    private func state(of game: SportsGame) -> SportsGameAttributes.ContentState {
        let feed: String = switch game.state { case .live: "in"; case .post: "post"; default: "pre" }
        return .init(homeScore: game.home.score, awayScore: game.away.score, detail: game.detail, state: feed, start: game.start)
    }

    /// Marked stale after a quarter of an hour without news, so an old score never passes for a current one.
    private func content(_ state: SportsGameAttributes.ContentState, from date: Date = Date()) -> ActivityContent<SportsGameAttributes.ContentState> {
        ActivityContent(state: state, staleDate: date.addingTimeInterval(state.state == "in" ? 15 * 60 : 3 * 3600))
    }

    /// From a game page that has just loaded the score.
    func update(_ game: SportsGame) async {
        if let activity = shown.first(where: { $0.attributes.gameUID == game.uid }) { return await apply(state(of: game), to: activity) }
        guard let activity = pending.first(where: { $0.attributes.gameUID == game.uid }) else { return }
        await recheck(activity, state(of: game))
        sync()
    }

    /// Asks the feed for every game on the lock screen or waiting for it: while Harbor is open, and in background refreshes.
    func refreshAll() async {
        for activity in shown + pending {
            if let fresh = await SportsActivityFeed.state(path: activity.attributes.path, eventID: activity.attributes.eventID) {
                if activity.activityState == .pending { await recheck(activity, fresh) } else { await apply(fresh, to: activity) }
            }
        }
        sync()
    }

    private func apply(_ state: SportsGameAttributes.ContentState, to activity: Activity<SportsGameAttributes>) async {
        if state.state == "post" {
            // The final score stays a while, then goes.
            await activity.end(content(state), dismissalPolicy: .after(Date().addingTimeInterval(45 * 60)))
            sync()
        } else if activity.content.state != state || activity.activityState == .stale {
            await activity.update(content(state))
        }
    }

    var hasRunning: Bool { !(shown + pending).isEmpty }

    /// While Harbor is in front: every half minute during a game, less often before one.
    /// One round at a time: asking again starts over at once.
    func keepUpdated() {
        updating?.cancel()
        updating = Task {
            while !Task.isCancelled, hasRunning {
                await refreshAll()
                let live = shown.contains { $0.content.state.state == "in" }
                try? await Task.sleep(for: .seconds(live ? 30 : 120))
            }
        }
    }
    @ObservationIgnored private var updating: Task<Void, Never>?
}

/// Passes the followed teams to the Home Screen widget.
enum SportsWidgetSync {
    @MainActor
    static func push() {
        let teams = SportsFavoritesStore.shared.teams.compactMap { team -> SportsWidgetTeam? in
            guard let def = SportsLeagueCatalog.league(key: team.leagueKey), !def.isScheduleOnly else { return nil }
            return SportsWidgetTeam(id: team.id, path: def.path, league: def.name, name: team.name, abbr: team.abbr, logo: team.logo)
        }
        let before = SportsWidgetVault.load()
        SportsWidgetVault.save(teams)
        if before != teams { WidgetCenter.shared.reloadAllTimelines() }
    }
}
