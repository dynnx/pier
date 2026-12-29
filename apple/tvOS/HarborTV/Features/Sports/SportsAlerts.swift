import Foundation
import Observation

/// One game or event to be told about.
struct SportsReminder: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var title: String
    var place: String
    var start: Date
    /// Events without a published time are announced once, on the morning of the day.
    var allDay = false
    var toldAhead: Bool?
    /// Something was said about it before, maybe with an earlier start: whoever heard that hears it when the game is canceled.
    var heard: Bool?
    /// Postponed without a new date: quiet until there is one.
    var isOff: Bool?
    /// The start that was given up. Some lists keep showing the game as postponed there after it has a new date.
    var offFrom: Date?
    /// The starts it had before. A list that has one of them is an older one.
    var before: [Date]?
}

extension SportsReminder {
    init?(_ game: SportsGame) {
        guard let start = game.start else { return nil }
        let day = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: start) ?? start
        self.init(id: game.uid, title: game.reminderTitle,
                  place: [game.leagueDef?.name, SportsFormat.broadcasts(game, limit: 2)].compactMap { $0 }.joined(separator: " · "),
                  start: game.timeSet ? start : day, allDay: !game.timeSet)
    }

    /// The game as these lists have it now. An older one may still show a postponed game on its old day, or at an even earlier start.
    /// `had`: the starts that were known already; an earlier start that wasn't is a new one. Off at `start`, or canceled, is the news then.
    static func listing(_ id: String, _ games: [SportsGame], had: [Date] = [], start own: Date? = nil) -> SportsGame? {
        let same = games.filter { $0.uid == id }, gone = same.filter { $0.postponed || $0.canceled }, off = gone.first { $0.postponed } ?? gone.first
        return same.first { game in
            guard game.state == .pre else { return false }
            guard let old = off?.start, let start = game.start else { return off == nil }
            return start > old || (off?.postponed == true && game.timeSet && start < old && !had.contains(start))
        } ?? gone.first { $0.canceled } ?? gone.first { $0.start == own } ?? off ?? same.first
    }
    /// Several answers as one. The coming games may be an older answer than the day's, still with a start from before a game was called
    /// off: an earlier start counts only when its own answer has the game as called off too.
    static func joined(_ lists: [[SportsGame]]) -> [SportsGame] {
        func isOff(_ game: SportsGame) -> Bool { game.postponed || game.canceled }
        let off = Dictionary(lists.joined().filter(isOff).map { ($0.uid, $0.start) }, uniquingKeysWith: { [$0, $1].compactMap { $0 }.max() })
        return lists.flatMap { list in
            let own = Set(list.filter(isOff).map(\.uid))
            return list.filter { game in
                guard game.state == .pre, !own.contains(game.uid), let old = off[game.uid] ?? nil, let start = game.start else { return true }
                return start > old
            }
        }
    }
    func listing(_ games: [SportsGame]) -> SportsGame? { Self.listing(id, games, had: (before ?? []).filter { $0 != start }, start: start) }

    /// What becomes of it now that its game is listed like this. Nil when that is canceled, or over already.
    /// `postponed`: the start at which the same lists still have it as postponed.
    func following(_ game: SportsGame, postponed: Date? = nil) -> SportsReminder? {
        if game.canceled || game.isPlayed { return nil }
        var new = self
        if game.postponed {
            // Nearer to the start that was given up than to the new one: that is known already.
            if isOff != true, let offFrom, let listed = game.start, abs(listed.timeIntervalSince(offFrom)) < abs(listed.timeIntervalSince(start)) { return self }
            new.isOff = true
            new.offFrom = game.start ?? start
            return new
        }
        guard let listed = SportsReminder(game) else { return self }
        // Under way before its time: it was moved forward.
        if game.state == .live, isOff != true, listed.allDay || listed.start >= start { return self }
        new.title = listed.title
        new.isOff = nil
        if let postponed { new.offFrom = postponed }
        if listed.allDay ? !Calendar.current.isDate(listed.start, inSameDayAs: start) : listed.start != start {
            if postponed == nil, isOff != true, isMoved(to: listed) { new.offFrom = start }
            new.before = ((before ?? []).filter { $0 != start } + [start]).suffix(8)
            new.start = listed.start; new.allDay = listed.allDay; new.toldAhead = nil
        }
        return new
    }

    /// Whether to look its game up again: just before it is told, now and then on the last day, and for a new date.
    func isDue(lookedAt: Date?, now: Date) -> Bool {
        let age = lookedAt.map { now.timeIntervalSince($0) } ?? .infinity, wait = start.timeIntervalSince(now)
        if isOff == true { return age >= 3600 && wait > -Self.waits }
        return wait <= 630 ? age >= 120 : age >= 900 && wait < 86400
    }
    /// This much later is another day, not a late start.
    static let anotherDay: TimeInterval = 12 * 3600
    /// Now on another day. One without an hour stands at nine and may be any time of its day: getting its hour is no move.
    func isMoved(to new: SportsReminder) -> Bool {
        if allDay, !new.allDay {
            // The day is the feed's own, an American one: a late game there is on the next morning elsewhere.
            var there = Calendar.current
            there.timeZone = TimeZone(identifier: "America/New_York") ?? there.timeZone
            let day = SportsDates.stamp(start)
            return new.start > start && SportsDates.stamp(new.start) != day && SportsDates.stamp(new.start, calendar: there) != day
        }
        let from = allDay ? start.addingTimeInterval(15 * 3600) : start, to = new.allDay ? new.start.addingTimeInterval(3 * 3600) : new.start
        return to.timeIntervalSince(from) >= Self.anotherDay
    }
    /// How long a postponed game may stay without a new date.
    static let waits: TimeInterval = 7 * 86400
}

extension SportsGame {
    /// What a reminder calls it: who plays, or the event and its round, day or ground while that isn't known.
    var reminderTitle: String {
        let known = [home, away].filter(\.isKnown).count
        if isFieldEvent || away.name.isEmpty || known == 2 { return title }
        let round = [context?.round ?? "", known == 0 ? note : ""].first { !$0.isEmpty } ?? ""
        // One side is better than the event alone, which its other matches share.
        if round.isEmpty, known == 1 { return "\(home.isKnown ? home.name : "TBD") vs \(away.isKnown ? away.name : "TBD")" }
        let day = Date.FormatStyle.dateTime.weekday().month().day()
        let event = SportsSide(name: context?.name ?? ""), ground = SportsSide(name: context?.venue ?? "")
        return [event.isKnown ? event.name : leagueDef?.name ?? league, round.isEmpty ? start?.formatted(timeSet ? day.hour().minute() : day) ?? "" : round,
                context?.round.isEmpty != false && ground.isKnown ? ground.name : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

extension SettingKey where Value == [SportsReminder] {
    static let sportsReminders = SettingKey("sports.tvReminders", default: [])
}
extension SettingKey where Value == [String] {
    /// Twitch channels to be told about when they go live (logins).
    static let sportsLiveAlerts = SettingKey("sports.liveAlerts", default: [])
}

/// Kick-off reminders and "this channel went live", shown as banners while Harbor is open: tvOS has no notifications.
@MainActor @Observable
final class SportsAlerts {
    static let shared = SportsAlerts()

    private(set) var reminders: [SportsReminder] = []
    private(set) var channels: [String] = []
    /// Channels on air at the last look, so each stream is announced once. Nil before the first look.
    @ObservationIgnored private var onAir: Set<String>?
    @ObservationIgnored private var lastLook = Date.distantPast
    @ObservationIgnored private var ticker: Task<Void, Never>?

    /// When each reminder's game was last asked for, and last found. The board is only read while Sports is open.
    @ObservationIgnored private var lookedAt: [String: Date] = [:]
    @ObservationIgnored private var foundAt: [String: Date] = [:]
    /// The tests give their own.
    @ObservationIgnored var board = SportsBoardStore.shared
    @ObservationIgnored var ask: ([SportsLeague], String) async -> SportsBoardSlice = { await SportsESPNClient.shared.board($0, dates: $1) }
    @ObservationIgnored var tell: (InAppBanner) -> Void = { InAppBanners.shared.show($0) }

    init() {
        reload()
        NotificationCenter.default.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reload() }
        }
    }

    private func reload() {
        reminders = AppSettings.shared[.sportsReminders]
        channels = AppSettings.shared[.sportsLiveAlerts]
        onAir = nil
        lastLook = .distantPast
        lookedAt = [:]; foundAt = [:]
    }
    private func save() { AppSettings.shared[.sportsReminders] = reminders }

    /// Called once at launch.
    func install() {
        guard ticker == nil else { return }
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                await self?.tick()
            }
        }
    }

    // MARK: Games

    func isSet(_ id: String) -> Bool { reminders.contains { $0.id == id } }

    func toggle(_ game: SportsGame) {
        if let reminder = SportsReminder(game) { toggle(reminder) }
    }

    func toggle(_ event: SportsSkatingEvent) {
        let morning = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: event.startDate()) ?? event.startDate()
        toggle(SportsReminder(id: event.id, title: "\(event.fullName) \(event.flag)", place: event.city, start: morning, allDay: true))
    }

    private func toggle(_ reminder: SportsReminder) {
        if isSet(reminder.id) { return remove(reminder.id) }
        reminders.append(reminder)
        save()
    }

    func remove(_ id: String) {
        reminders.removeAll { $0.id == id }
        InAppBanners.shared.dismiss(id: "sports:\(id)")
        save()
    }

    // MARK: Twitch channels

    func follows(_ channel: SportsTwitchChannel) -> Bool { channels.contains(channel.login) }
    func toggle(_ channel: SportsTwitchChannel) {
        if follows(channel) { channels.removeAll { $0 == channel.login } } else {
            channels.append(channel.login)
            // A channel already on air is not news.
            onAir?.insert(channel.login)
        }
        AppSettings.shared[.sportsLiveAlerts] = channels
    }

    // MARK: Time passing

    private func tick() async {
        guard AppGates.isPastGates, AppGates.roomAllowed(.sports) else { return }
        await look()
        remind()
        guard !channels.isEmpty, Date().timeIntervalSince(lastLook) > 180 else { return }
        lastLook = Date()
        let wanted = SportsTwitch.channels.filter { channels.contains($0.login) }
        guard let live = await SportsTwitch.live(wanted) else { return }
        if let before = onAir {
            for channel in wanted where live.contains(channel.login) && !before.contains(channel.login) {
                InAppBanners.shared.show(InAppBanner(id: "sports-live:\(channel.login)", symbol: "dot.radiowaves.left.and.right", title: "\(channel.name) is live",
                                                     message: "On Twitch now. Open it from Esports in Sports.", kept: "On Twitch"))
            }
        }
        onAir = live
    }

    /// Asks for the games whose reminders are about to come. Without an answer a reminder stays as it is.
    func look(now: Date = Date()) async {
        let due = reminders.compactMap { reminder in
            reminder.isDue(lookedAt: lookedAt[reminder.id], now: now) ? SportsLeagueCatalog.league(tag: reminder.id.components(separatedBy: ":")[0]).map { (reminder, $0) } : nil
        }
        guard !due.isEmpty else { return }
        var asked: [String: Set<SportsLeague>] = [:], lists: [[SportsGame]] = []
        for (reminder, league) in due {
            lookedAt[reminder.id] = now
            // ESPN files a game under its American day.
            var calendar = Calendar.current
            if !league.isScheduleOnly, let eastern = TimeZone(identifier: "America/New_York") { calendar.timeZone = eastern }
            asked[SportsDates.stamp(reminder.start, calendar: calendar), default: []].insert(league)
        }
        for (day, leagues) in asked { lists.append(await ask(Array(leagues), day).games) }
        // No longer there, or only as postponed: it may have moved. The same two weeks as the board.
        asked = [:]
        let ahead = now.addingTimeInterval(14 * 86400), days = SportsReminder.joined(lists)
        for (reminder, league) in due where reminder.listing(days)?.postponed != false {
            let dates = SportsLeagueCatalog.calendarGroups.contains(league.group) ? SportsDates.years(now, ahead) : [SportsDates.monthStamp(now), SportsDates.monthStamp(ahead)]
            for date in dates { asked[date, default: []].insert(league) }
        }
        for (dates, leagues) in asked { lists.append(await ask(Array(leagues), dates).games) }
        let games = SportsReminder.joined(lists)
        for (reminder, _) in due where reminder.listing(games) != nil { foundAt[reminder.id] = now }
        follow(games)
    }

    /// A game that moved moves its reminder; one that is canceled takes it away. A postponement is always told, once (BUG 530), a canceled game only
    /// to whoever heard of it before.
    private func follow(_ games: [SportsGame], except known: Set<String> = []) {
        let new = reminders.compactMap { reminder in
            known.contains(reminder.id) ? reminder : reminder.listing(games).map { game in reminder.following(game, postponed: games.first { $0.uid == reminder.id && $0.postponed }?.start) } ?? reminder
        }
        guard new != reminders else { return }
        let old = reminders
        for reminder in old where !new.contains(where: { $0.id == reminder.id && $0.isOff != true }) { InAppBanners.shared.dismiss(id: "sports:\(reminder.id)") }
        reminders = new
        save()
        for reminder in old where !known.contains(reminder.id) {
            let now = new.first { $0.id == reminder.id }, news: String
            if let now {
                // An older list may have brought the first start back for a while: the new one was told already.
                let isNews = now.isOff == true || (reminder.isMoved(to: now) && reminder.before?.contains(now.start) != true)
                guard reminder.isOff != true, isNews else { continue }
                if let index = reminders.firstIndex(where: { $0.id == now.id }) { reminders[index].heard = true; save() }
                news = now.isOff == true ? "Postponed" : "Postponed to \(now.allDay ? SportsFormat.day(now.start) : SportsFormat.start(now.start))"
            } else {
                guard (reminder.heard ?? reminder.toldAhead) == true, reminder.listing(games)?.canceled == true else { continue }
                news = "Canceled"
            }
            InAppBanners.shared.dismiss(id: "sports:\(reminder.id)")
            tell(InAppBanner(id: "sports:\(reminder.id)", symbol: "bell.fill", title: now?.title ?? reminder.title,
                             message: [news, reminder.place].filter { !$0.isEmpty }.joined(separator: " · ")))
        }
    }

    func remind(now: Date = Date()) {
        guard !reminders.isEmpty else { return }
        // What was found here counts until the board is newer; its coming games may be a quarter of an hour old.
        let read = board.updatedAt ?? .distantPast
        follow(SportsReminder.joined([board.today, board.upcoming]), except: Set(foundAt.filter { read < $0.value + SportsBoardStore.upcomingInterval }.keys))
        let count = reminders.count
        var changed = false
        for index in reminders.indices where reminders[index].isOff != true {
            let reminder = reminders[index], wait = reminder.start.timeIntervalSince(now)
            if !reminder.allDay, reminder.toldAhead != true, wait > 30, wait <= 600 {
                reminders[index].toldAhead = true; reminders[index].heard = true; changed = true
                show(reminder, "Starts in \(Int((wait / 60).rounded(.up))) min")
            } else if wait <= 30, wait > -3 * 3600 || (reminder.allDay && Calendar.current.isDate(reminder.start, inSameDayAs: now)) {
                show(reminder, reminder.allDay ? "Today" : wait > -120 ? "Starting now" : "On since \(reminder.start.formatted(date: .omitted, time: .shortened))")
            }
        }
        reminders.removeAll { $0.start.timeIntervalSince(now) <= ($0.isOff == true ? -SportsReminder.waits : 30) }
        if changed || reminders.count != count { save() }
    }

    private func show(_ reminder: SportsReminder, _ when: String) {
        let channel = SportsHomeStore.shared.watchable.first { $0.game.uid == reminder.id }
        tell(InAppBanner(id: "sports:\(reminder.id)", symbol: "bell.fill", title: reminder.title,
                         message: [when, reminder.place].filter { !$0.isEmpty }.joined(separator: " · "),
                         actionTitle: channel == nil ? nil : "Watch",
                         action: channel.map { c in { SportsWatchHooks.playChannel(c.match.channel, c.game) } }, kept: reminder.place))
    }
}
