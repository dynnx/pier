import Foundation
import Observation
import UserNotifications

/// Kick-off alerts: for single games, and for every game of the teams being followed. Local notifications only.
@MainActor
@Observable
final class SportsReminders {
    static let shared = SportsReminders()
    private static let prefix = "harbor.sports."
    /// iOS allows 64 pending alerts per app and episodes may use 48 of them.
    private static let limit = 14

    /// Games picked one by one, by `SportsGame.uid`.
    private(set) var picked: Set<String>
    /// An alert for every game of a followed team.
    private(set) var followsTeams: Bool
    private(set) var denied = false
    /// How long before the start alerts come, unless a game has its own choice.
    private(set) var defaultLead: SportsReminderLead
    /// When each alert was set to come, by id. Kept three days past that moment.
    private var queued: [String: Double] { didSet { d.set(queued, forKey: "sports.reminderTimes") } }
    /// Own choices by `SportsGame.uid`, in minutes.
    private(set) var leads: [String: Int]
    /// When the teams of a match picked by hand play each other again, as listed next to it.
    private var others: [String: [Double]]
    /// The start each alert was last set for, and what was told about games that moved.
    @ObservationIgnored private var starts: SportsReminderStarts { didSet { if starts != oldValue { d.set(starts.saved, forKey: "sports.reminderStarts") } } }
    @ObservationIgnored private let d = UserDefaults.standard
    /// When each game was last looked up outside the Sports page.
    @ObservationIgnored private var lookedAt: [String: Date] = [:]
    @ObservationIgnored private var updating: Task<Void, Never>?
    /// Stands in for iOS in the tests.
    @ObservationIgnored var queue: (any AlertQueue)?
    @ObservationIgnored private var center: any AlertQueue { queue ?? UNUserNotificationCenter.current() }

    private init() {
        picked = Set(d.stringArray(forKey: "sports.reminders") ?? [])
        followsTeams = d.bool(forKey: "sports.teamReminders")
        defaultLead = SportsReminderLead(rawValue: d.integer(forKey: "sports.reminderLead")) ?? .ten
        leads = d.dictionary(forKey: "sports.reminderLeads") as? [String: Int] ?? [:]
        others = d.dictionary(forKey: "sports.reminderOthers") as? [String: [Double]] ?? [:]
        starts = SportsReminderStarts(d.dictionary(forKey: "sports.reminderStarts") as? [String: [Double]] ?? [:])
        let recent = Date().addingTimeInterval(-3 * 86400).timeIntervalSince1970
        queued = (d.dictionary(forKey: "sports.reminderTimes") as? [String: Double] ?? [:]).filter { $0.value > recent }
    }

    func lead(for uid: String) -> SportsReminderLead { leads[uid].flatMap(SportsReminderLead.init) ?? defaultLead }

    func setDefaultLead(_ lead: SportsReminderLead) async {
        defaultLead = lead
        d.set(lead.rawValue, forKey: "sports.reminderLead")
        await sync(SportsBoardStore.shared.all)
    }

    /// Sets a reminder with its own lead time, or moves the one there is.
    func set(_ game: SportsGame, lead: SportsReminderLead) async {
        guard await allowed() else { return }
        picked.insert(game.uid)
        leads[game.uid] = lead.rawValue
        saveLeads()
        d.set(Array(picked), forKey: "sports.reminders")
        if let alert = alert(game) { await schedule(alert) }
        Haptics.success()
    }

    private func saveLeads() {
        leads = leads.filter { picked.contains($0.key) }
        d.set(leads, forKey: "sports.reminderLeads")
    }

    func isSet(_ game: SportsGame) -> Bool { picked.contains(game.uid) }

    private func allowed() async -> Bool {
        let ok = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        denied = !ok
        return ok
    }

    func isSet(_ match: SportsEsportsMatch) -> Bool { picked.contains(match.id) }

    /// What an alert needs, from a game or an esports match.
    private struct Alert {
        var id: String; var title: String; var start: Date; var place: String
        /// Set for whole-day events: the alert comes at `start` with this text instead of ahead of it.
        var note: String? = nil
        /// The followed teams it is for, so it can go when they are unfollowed.
        var teams: [String] = []
        var league = ""
        /// When it may start: any time of the day while only the day is known.
        var span: ClosedRange<Double> {
            let from = start.timeIntervalSince1970
            return note == nil ? from...from : (from + 3 * 3600)...(from + 15 * 3600)
        }
    }
    private func alert(_ game: SportsGame) -> Alert? {
        guard let start = game.start else { return nil }
        guard game.timeSet else {
            // No time published: an alert in the morning, for games picked by hand only.
            guard picked.contains(game.uid), let morning = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: start) else { return nil }
            return Alert(id: game.uid, title: SportsReminderName.of(game), start: morning, place: "", note: "This is today. The start time wasn't published.",
                         league: game.leagueDef?.name ?? "")
        }
        return Alert(id: game.uid, title: SportsReminderName.of(game), start: start, place: [game.leagueDef?.name, SportsFormat.broadcasts(game, limit: 2)].compactMap { $0 }.joined(separator: " · "),
                     teams: [SportsFavoritesStore.shared.followedTeam(in: game)?.uid].compactMap { $0 }, league: game.leagueDef?.name ?? "")
    }
    private func alert(_ match: SportsEsportsMatch) -> Alert {
        Alert(id: match.id, title: SportsReminderName.of(match), start: match.start, place: [match.title.name, match.eventName].filter { !$0.isEmpty }.joined(separator: " · "),
              teams: SportsEsportsStore.shared.teams.filter(match.involves).map(\.id), league: match.title.name)
    }

    func isSet(_ event: SportsSkatingEvent) -> Bool { picked.contains(event.id) }
    /// Skating sessions have no published times here, so the alert comes at 9 in the morning of the first day.
    private func alert(_ event: SportsSkatingEvent) -> Alert {
        let morning = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: event.startDate()) ?? event.startDate()
        return Alert(id: event.id, title: "\(event.fullName) \(event.flag)", start: morning, place: "",
                     note: "\(event.discipline.name) starts today in \(event.city).")
    }
    func toggle(_ event: SportsSkatingEvent) async { await toggle(event.id) { alert(event) } }

    func toggle(_ game: SportsGame) async { await toggle(game.uid) { alert(game) } }
    func toggle(_ match: SportsEsportsMatch) async {
        await toggle(match.id) { alert(match) }
        noteOthers()
    }
    private func toggle(_ uid: String, _ alert: () -> Alert?) async {
        if picked.remove(uid) != nil {
            let id = Self.prefix + uid
            center.removePendingNotificationRequests(withIdentifiers: [id])
            saveLeads()
        } else {
            guard await allowed() else { return }
            picked.insert(uid)
            if let alert = alert() { await schedule(alert) }
            Haptics.success()
        }
        d.set(Array(picked), forKey: "sports.reminders")
    }

    func setFollowsTeams(_ on: Bool) async {
        if on { guard await allowed() else { return } }
        followsTeams = on
        d.set(on, forKey: "sports.teamReminders")
        await sync(SportsBoardStore.shared.all)
    }

    /// An alert that is waiting in iOS.
    struct Waiting { var uid: String; var title = ""; var date: Date?; var teams: [String]? }

    /// The alerts to have, of the waiting ones and what the board wants. The board starts empty and fills league by league,
    /// so a game it doesn't have is no reason to drop its alert. That goes when the game is there and no longer wanted, when
    /// its league or esports game has answered in full without it, when its teams aren't followed any more, or when sooner ones fill
    /// the queue.
    static func kept(_ waiting: [Waiting], wanted: [(uid: String, start: Date)], known: Set<String>, settled: Set<String>,
                     picked: Set<String>, following: Set<String>?, limit: Int) -> Set<String> {
        let unseen = waiting.filter { alert in
            guard let following, !known.contains(alert.uid), !picked.contains(alert.uid),
                  !settled.contains(alert.uid.components(separatedBy: ":")[0]) else { return false }
            // Set by an older version, which didn't note the teams.
            guard let teams = alert.teams else { return true }
            return !following.isDisjoint(with: teams)
        }
        let queue = (wanted.map { ($0.uid, $0.start) } + unseen.map { ($0.uid, $0.date ?? .distantFuture) })
            .sorted { $0.1 < $1.1 }.prefix(limit)
        return picked.union(queue.map(\.0))
    }

    /// The game's list when it is the wiki's, which is always whole. Counter-Strike's is while Bo3.gg refuses.
    private static func wikiList(_ title: SportsEsportsTitle) -> [SportsEsportsMatch]? {
        guard let list = feed(title), !list.isEmpty, list.allSatisfy({ WikiMatch($0.id) != nil }) else { return nil }
        return list
    }
    private static func feed(_ title: SportsEsportsTitle) -> [SportsEsportsMatch]? {
        let board = SportsBoardStore.shared
        return board.esportsTitles.contains(title) && !board.esportsFailed.contains(title) ? board.esports[title]?.matches : nil
    }
    private static func title(of uid: String) -> SportsEsportsTitle? { SportsEsportsTitle(rawValue: uid.components(separatedBy: ":")[0]) }

    /// Called off: the wiki lists its matches without this one.
    private static func isOffTheWiki(_ uid: String) -> Bool {
        WikiMatch(uid) != nil && title(of: uid).flatMap(wikiList)?.contains { $0.id == uid } == false
    }

    /// The match a missing one is listed as now: it moved, or the other site's list came in. `alert`: its alert, which has the
    /// teams' names when the id doesn't.
    private static func match(for uid: String, _ alert: Waiting?, notAt others: [Double] = []) -> SportsEsportsMatch? {
        guard let title = title(of: uid), let list = feed(title), !list.contains(where: { $0.id == uid }) else { return nil }
        let old = WikiMatch(uid), isWiki = wikiList(title) != nil
        // The other sites' ids stay as they are.
        guard old != nil || isWiki, let start = old?.start ?? alert?.date,
              let names = (old?.teams ?? alert?.title.replacingOccurrences(of: " vs ", with: "-"))?.lowercased() else { return nil }
        func gap(_ match: SportsEsportsMatch) -> TimeInterval { abs(match.start.timeIntervalSince(start)) }
        return list.filter { match in
            guard match.state == .upcoming, match.start > Date(), match.teams.count == 2, match.teams.allSatisfy(\.isDecided) else { return false }
            // Bo3.gg lists two days only: a match further off is another one of the same teams.
            return plays(match, names) && (isWiki || gap(match) < 86400) && !others.contains { abs(match.start.timeIntervalSince1970 - $0) < 900 }
        }.min { gap($0) < gap($1) }
    }
    private static func plays(_ match: SportsEsportsMatch, _ names: String) -> Bool {
        let teams = match.teams.map { $0.name.lowercased() }
        return names == teams.joined(separator: "-") || names == teams.reversed().joined(separator: "-")
    }

    /// The same for a match picked by hand, which is one match and not the teams' next one: a missing one has moved when it
    /// hadn't begun and its teams now play within a day of its time, at an hour that wasn't listed beside it before.
    private func moved(_ uid: String, _ alert: Waiting?) -> SportsEsportsMatch? {
        let old = WikiMatch(uid)?.start
        // An alert comes ahead of its match, or at once when that was close.
        let starts = old.map { [$0] } ?? alert?.date.map { [$0, $0 + lead(for: uid).seconds] } ?? []
        guard let first = starts.first, first > Date(), let match = Self.match(for: uid, alert, notAt: others[uid, default: []]),
              starts.contains(where: { abs(match.start.timeIntervalSince($0)) < 86400 }) else { return nil }
        return match
    }

    private func noteOthers() {
        var new = others.filter { picked.contains($0.key) }
        for uid in picked {
            guard let title = Self.title(of: uid), let list = Self.feed(title), let own = list.first(where: { $0.id == uid }) else { continue }
            let names = own.teams.map { $0.name.lowercased() }.joined(separator: "-")
            new[uid] = list.filter { $0.id != uid && Self.plays($0, names) }.map(\.start.timeIntervalSince1970)
        }
        guard new != others else { return }
        others = new
        d.set(others, forKey: "sports.reminderOthers")
    }

    /// A match picked by hand that is listed under another id now takes its alert and its own time along.
    private func movePicked(_ waiting: [Waiting]) {
        var moved = false
        for uid in picked {
            guard let new = self.moved(uid, waiting.first { $0.uid == uid })?.id else { continue }
            picked.remove(uid)
            if picked.insert(new).inserted {
                leads[new] = leads[uid]
                queued[new] = queued[uid]
                others[new] = others[uid]
                starts.move(uid, to: new)
            }
            moved = true
        }
        guard moved else { return }
        saveLeads()
        d.set(Array(picked), forKey: "sports.reminders")
    }

    // MARK: Away from the Sports page

    /// Games with an alert, come or not, that start within a day.
    private func soon(_ now: Date = Date()) -> [String: Date] {
        starts.soon(now).filter { queued[$0.key] != nil && (picked.contains($0.key) || followsTeams) }
    }
    /// Postponed ones without a new date.
    private func waiting(_ now: Date = Date()) -> [String: Date] { starts.waiting(now).filter { picked.contains($0.key) || followsTeams } }
    var hasSoon: Bool { !soon().isEmpty || !waiting().isEmpty }

    /// Looks up the games that start soon, until they do: one may be off after its alert has come. Without an answer nothing changes.
    func look(now: Date = Date()) async {
        var due: [(uid: String, league: SportsLeague)] = [], asked: [String: Set<SportsLeague>] = [:], lists: [[SportsGame]] = []
        let waiting = waiting(now)
        for (uid, start) in soon(now).merging(waiting, uniquingKeysWith: { $1 }) {
            // Two minutes apart just before the start, a quarter of an hour before that, and hourly for a new date.
            guard now.timeIntervalSince(lookedAt[uid] ?? .distantPast) >= (waiting[uid] != nil ? 3600 : start.timeIntervalSince(now) <= 630 ? 120 : 900),
                  let league = SportsLeagueCatalog.league(tag: uid.components(separatedBy: ":")[0]) else { continue }
            lookedAt[uid] = now
            due.append((uid, league))
            // ESPN files a game under its American day. Of one without an hour the end of its day is noted.
            var calendar = Calendar.current
            if !league.isScheduleOnly, let eastern = TimeZone(identifier: "America/New_York") { calendar.timeZone = eastern }
            asked[SportsDates.stamp(start - 1, calendar: calendar), default: []].insert(league)
        }
        guard !due.isEmpty else { return }
        let ask = SportsBoardStore.shared.ask
        for (day, leagues) in asked { lists.append(await ask(Array(leagues), day, false).games) }
        // No longer there, or only as postponed: it may have moved. The same two weeks as the board.
        asked = [:]
        let ahead = now.addingTimeInterval(14 * 86400), days = lists.flatMap { $0 }
        for (uid, league) in due where days.filter({ $0.uid == uid }).allSatisfy(\.postponed) {
            let dates = SportsLeagueCatalog.calendarGroups.contains(league.group) ? SportsDates.years(now, ahead) : [SportsDates.monthStamp(now), SportsDates.monthStamp(ahead)]
            for date in dates { asked[date, default: []].insert(league) }
        }
        for (dates, leagues) in asked { lists.append(await ask(Array(leagues), dates, false).games) }
        let uids = Set(due.map(\.uid)), found = SportsReminderStarts.joined(lists).filter { uids.contains($0.uid) }
        if !found.isEmpty { await sync(found, isBoard: false, now: now) }
    }

    /// While Pier is in front.
    func keepUpdated() {
        updating?.cancel()
        updating = Task {
            while !Task.isCancelled {
                await look()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }
    func stop() { updating?.cancel(); updating = nil }

    /// Brings the queue in line with the board: moved kick-offs move, unfollowed teams and games that are called off go quiet.
    /// `isBoard`: false for a few games looked up by themselves, which say nothing about the others.
    func sync(_ games: [SportsGame], isBoard: Bool = true, now: Date = Date()) async {
        guard followsTeams || !picked.isEmpty || !queued.isEmpty else { return }
        let waiting = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(Self.prefix) }.map {
            Waiting(uid: String($0.identifier.dropFirst(Self.prefix.count)), title: $0.content.title, date: ($0.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate(),
                    teams: $0.content.userInfo["teams"] as? [String])
        }
        let favorites = SportsFavoritesStore.shared
        let esports = SportsEsportsStore.shared
        let matches = esports.matches(nil)
        // An older list still has a postponed game on its old day. One that has it as canceled too isn't old.
        let stale = Set(games.filter { $0.postponed && starts.isOld($0.uid, $0.start?.timeIntervalSince1970) }.map(\.uid))
            .subtracting(games.filter(\.canceled).map(\.uid))
        let known = Set(games.map(\.uid) + matches.map(\.id)).subtracting(stale)
        movePicked(waiting)
        noteOthers()
        let wanted = (games.filter { $0.state == .pre && (picked.contains($0.uid) || (followsTeams && favorites.involvesFollowedTeam($0))) }.compactMap(alert)
            + matches.filter { $0.state == .upcoming && (picked.contains($0.id) || (followsTeams && esports.follows($0))) }.map(alert))
            .filter { $0.start > Date() }.sorted { $0.start < $1.start }
        // A team whose game is switched off waits like one of a league that is: no alerts, and no places taken.
        let shown = Set(SportsBoardStore.shared.esportsTitles)
        let following = favorites.teams.map(\.uid) + esports.teams.filter { shown.contains($0.title) }.map(\.id)
        let settled = isBoard ? SportsBoardStore.shared.settled.union(SportsBoardStore.shared.esportsSettled) : []
        let ahead = Set(wanted.map(\.id)), horizon = Date().addingTimeInterval(13 * 86400)
        let off = Set(waiting.filter { alert in
            if stale.contains(alert.uid) { return false }
            if known.contains(alert.uid) { return !ahead.contains(alert.uid) }
            if Self.isOffTheWiki(alert.uid) || !picked.contains(alert.uid) && Self.match(for: alert.uid, alert) != nil { return true }
            guard picked.contains(alert.uid), settled.contains(alert.uid.components(separatedBy: ":")[0]) else { return false }
            // Picked by hand, and gone from a list that is whole. The choice stays, so it gets its alert again if it comes back.
            if let title = Self.title(of: alert.uid) { return shown.contains(title) && WikiMatch(alert.uid) == nil && Self.wikiList(title) == nil }
            // The board looks two weeks ahead.
            return alert.date.map { $0 < horizon } ?? false
        }.map(\.uid))
        let keep = Self.kept(waiting.filter { !off.contains($0.uid) }, wanted: wanted.map { ($0.id, $0.start) }, known: known, settled: settled,
                             picked: picked, following: followsTeams ? Set(following) : nil, limit: Self.limit).subtracting(off)
        center.removePendingNotificationRequests(withIdentifiers: waiting.map(\.uid).filter { !keep.contains($0) }.map { Self.prefix + $0 })
        let news = postponed(isBoard ? games + SportsBoardStore.shared.postponed : games, wanted, now)
        center.removePendingNotificationRequests(withIdentifiers: news.off.map { Self.prefix + $0 })
        for alert in news.told { await tell(alert) }
        for alert in wanted where keep.contains(alert.id) && !news.off.contains(alert.id) {
            // Once its alert has come, a game gets no second, later one, unless it moved.
            let lead = lead(for: alert.id)
            if let fired = queued[alert.id], fired <= now.timeIntervalSince1970 { starts.hear(alert.id) }
            if alert.note == nil, let fired = queued[alert.id], fired <= Date().timeIntervalSince1970, SportsReminderLead.fitting(lead, start: alert.start) != lead { continue }
            await schedule(alert)
        }
    }

    /// The games with a reminder that are off for now, and what there is to tell: each postponement once, with the new start when
    /// it is known, and a canceled game when something was said about it. All of it is noted before anything is sent.
    private func postponed(_ games: [SportsGame], _ wanted: [Alert], _ now: Date) -> (off: Set<String>, told: [(title: String, body: String)]) {
        var off: Set<String> = [], told: [(title: String, body: String)] = [], moved: Set<String> = []
        for alert in wanted {
            // An older version noted only when the alert comes.
            let old = queued[alert.id].map { $0 + lead(for: alert.id).seconds + 12 * 3600 }
            guard starts.isAnotherDay(alert.id, alert.span.lowerBound, old: old) else { continue }
            moved.insert(alert.id)
            // Whether its alert has come is about the old day.
            queued[alert.id] = nil
            guard starts.isNews(alert.id, from: old) else { continue }
            let day = alert.note == nil ? alert.start.formatted(.dateTime.weekday().month().day().hour().minute())
                : alert.start.formatted(.dateTime.weekday().month().day())
            told.append((alert.title, ["Postponed to \(day)", alert.league].filter { !$0.isEmpty }.joined(separator: " · ")))
        }
        for game in games where game.postponed && !moved.contains(game.uid) && !off.contains(game.uid) {
            let had = queued[game.uid] != nil || starts.has(game.uid)
            guard picked.contains(game.uid) || (followsTeams && had && SportsFavoritesStore.shared.involvesFollowedTeam(game)) else { continue }
            let start = game.start?.timeIntervalSince1970
            // An older list: this start was told as postponed, and the new one is known by now.
            guard !starts.isOld(game.uid, start) else { continue }
            // Its new start is there as well, within the same day.
            if let start, wanted.contains(where: { $0.id == game.uid && $0.note == nil && starts.isNew(game.uid, $0.span.lowerBound, postponed: start) }) {
                starts.giveUp(game.uid, start)
                continue
            }
            off.insert(game.uid)
            queued[game.uid] = nil
            guard starts.isNews(game.uid, from: start ?? Date().timeIntervalSince1970) else { continue }
            told.append((SportsReminderName.of(game), ["Postponed", "no new date yet", game.leagueDef?.name ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")))
        }
        for game in games where game.canceled && !moved.contains(game.uid) {
            // Before that, its alert just goes.
            guard starts.wasHeard(game.uid) || queued[game.uid].map({ $0 <= now.timeIntervalSince1970 }) ?? false,
                  picked.contains(game.uid) || (followsTeams && SportsFavoritesStore.shared.involvesFollowedTeam(game)),
                  starts.isCanceledNews(game.uid, from: game.start?.timeIntervalSince1970) else { continue }
            told.append((SportsReminderName.of(game), ["Canceled", game.leagueDef?.name ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")))
        }
        return (off, told)
    }

    private func tell(_ news: (title: String, body: String)) async {
        let content = UNMutableNotificationContent()
        content.title = news.title
        content.body = news.body
        content.sound = .default
        content.threadIdentifier = "harbor.sports"
        try? await center.add(UNNotificationRequest(identifier: "harbor.postponed.\(UUID().uuidString)", content: content, trigger: nil))
    }

    private func schedule(_ alert: Alert) async {
        let start = alert.start, place = alert.place
        guard start > Date() else { return }
        let content = UNMutableNotificationContent()
        content.title = alert.title
        let lead = alert.note == nil ? SportsReminderLead.fitting(lead(for: alert.id), start: start) : nil
        content.body = alert.note ?? ((lead?.text(start) ?? "Starting now.") + (place.isEmpty ? "" : " \(place)"))
        content.sound = .default
        content.threadIdentifier = "harbor.sports"
        content.userInfo = ["teams": alert.teams]
        let fire = start.addingTimeInterval(-(lead?.seconds ?? 0))
        queued[alert.id] = fire.timeIntervalSince1970
        starts.set(alert.id, alert.span.upperBound)
        var parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
        // A game starts at one moment wherever the phone is; "9 in the morning" is that of the place it is in.
        if alert.note == nil { parts.timeZone = Calendar.current.timeZone }
        try? await center.add(UNNotificationRequest(identifier: Self.prefix + alert.id, content: content,
                                                    trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
    }
}

/// A match by the wiki's id, "r6:1790000000-Harbor Gulls-Pine Foxes": it has the start and the teams, so a match that moves gets
/// another one.
private struct WikiMatch {
    var start: Date
    var teams: String

    init?(_ uid: String) {
        let parts = uid.split(separator: ":", maxSplits: 1)
        guard parts.count == 2, let title = SportsEsportsTitle(rawValue: String(parts[0])), [.cs2, .r6, .overwatch, .cod].contains(title) else { return nil }
        let stamp = parts[1].prefix { $0.isASCII && $0.isNumber }, rest = parts[1].dropFirst(stamp.count)
        guard let seconds = Double(stamp), rest.hasPrefix("-"), rest.count > 1 else { return nil }
        start = Date(timeIntervalSince1970: seconds)
        teams = String(rest.dropFirst())
    }
}
