import SwiftUI

/// How long before a start an alert comes.
enum SportsReminderLead: Int, CaseIterable, Identifiable {
    case five = 5, ten = 10, fifteen = 15, hour = 60, day = 1440
    var id: Int { rawValue }
    var name: String {
        switch self {
        case .hour: "1 hour before"
        case .day: "1 day before"
        default: "\(rawValue) minutes before"
        }
    }
    var seconds: TimeInterval { TimeInterval(rawValue * 60) }

    /// The text of an alert that comes this long before `start`.
    func text(_ start: Date) -> String {
        switch self {
        case .hour: "Starts in an hour."
        case .day: "Starts tomorrow at \(start.formatted(date: .omitted, time: .shortened))."
        default: "Starts in \(rawValue) minutes."
        }
    }

    /// The choice itself, or the longest one that still lies ahead. Nil when the start is minutes away.
    static func fitting(_ wanted: SportsReminderLead, start: Date, now: Date = Date()) -> SportsReminderLead? {
        allCases.filter { $0.rawValue <= wanted.rawValue && start.timeIntervalSince(now) > $0.seconds + 60 }.max { $0.rawValue < $1.rawValue }
    }
}

/// What a reminder calls a match: who plays, or the event and its round while that isn't known. A race or show goes by its event.
enum SportsReminderName {
    static func isKnown(_ name: String) -> Bool { SportsSide(name: name).isKnown }
    static func of(_ game: SportsGame) -> String {
        if game.isFieldEvent || game.away.name.isEmpty || (isKnown(game.home.name) && isKnown(game.away.name)) { return game.title }
        // The note says which game of a play-off it is; a team that is known says more.
        let one = isKnown(game.home.name) || isKnown(game.away.name)
        let round = [game.context?.round ?? "", one ? "" : game.note].first { !$0.isEmpty } ?? ""
        return unknown(event: game.context?.name ?? "", round: round, league: game.leagueDef?.name ?? game.league, sides: [game.home.name, game.away.name],
                       place: game.context?.round.isEmpty == false ? "" : game.context?.venue ?? "",
                       start: game.start, hasHour: game.timeSet)
    }
    static func of(_ match: SportsEsportsMatch) -> String {
        let sides = match.teams.map(\.name)
        if sides.count > 1, sides.allSatisfy(isKnown) { return sides.joined(separator: " vs ") }
        return unknown(event: match.eventName, round: match.stage, league: match.title.name, sides: sides, start: match.start, hasHour: true)
    }
    private static func unknown(event: String, round: String, league: String, sides: [String], place: String = "", start: Date?, hasHour: Bool) -> String {
        // One side is better than the event alone, which its other matches share.
        if round.isEmpty, sides.count > 1, sides.contains(where: isKnown) { return sides.map { isKnown($0) ? $0 : "TBD" }.joined(separator: " vs ") }
        // With nothing else to tell two of them apart, the day does.
        let day = Date.FormatStyle.dateTime.weekday().month().day()
        let which = round.isEmpty ? start?.formatted(hasHour ? day.hour().minute() : day) ?? "" : round
        // Two may still share it; where they are played differs.
        return [isKnown(event) ? event : league, which, isKnown(place) ? place : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// The start each reminder was last set for, the ones that were already told as postponed and as canceled, and whether an alert has
/// come for an earlier start.
struct SportsReminderStarts: Equatable {
    /// A start this much later is another day, not a late one.
    static let anotherDay: Double = 12 * 3600
    private var set: [String: Double] = [:]
    private var told: [String: Double] = [:]
    private var canceled: [String: Double] = [:]
    private var heard: Set<String> = []
    /// The starts each had before. A list that has one of them is an older one.
    private var before: [String: [Double]] = [:]

    init(_ saved: [String: [Double]] = [:], now: Date = Date()) {
        // Some games are played months later.
        for (uid, row) in saved where row.count >= 2 && row[0] > now.timeIntervalSince1970 - 200 * 86400 {
            set[uid] = row[0]
            if row[1] > 0 { told[uid] = row[1] }
            // Older versions saved two.
            guard row.count >= 4 else { continue }
            if row[2] > 0 { canceled[uid] = row[2] }
            if row[3] > 0 { heard.insert(uid) }
            if row.count > 4 { before[uid] = Array(row[4...]) }
        }
    }
    var saved: [String: [Double]] { Dictionary(uniqueKeysWithValues: set.map { ($0.key, [$0.value, told[$0.key] ?? 0, canceled[$0.key] ?? 0, heard.contains($0.key) ? 1 : 0] + (before[$0.key] ?? [])) }) }

    func has(_ uid: String) -> Bool { set[uid] != nil }
    /// The games that start from `now` on, within the next day, and when.
    func soon(_ now: Date) -> [String: Date] {
        set.filter { canceled[$0.key] != $0.value }.mapValues { Date(timeIntervalSince1970: $0) }.filter { $0.value > now && $0.value < now.addingTimeInterval(86400) }
    }
    /// The games told as postponed that have no new date yet, up to a week after the old one.
    func waiting(_ now: Date) -> [String: Date] {
        set.filter { told[$0.key] == $0.value && canceled[$0.key] != $0.value }.mapValues { Date(timeIntervalSince1970: $0) }.filter { $0.value > now.addingTimeInterval(-7 * 86400) }
    }
    mutating func hear(_ uid: String) { heard.insert(uid) }
    /// Something was said about it: an alert, or that it is postponed.
    func wasHeard(_ uid: String) -> Bool { heard.contains(uid) || told[uid] != nil }
    /// True once for each start that is canceled, also when it was told as postponed. An older list that has it as postponed is no news then.
    mutating func isCanceledNews(_ uid: String, from start: Double?) -> Bool {
        let from = set[uid] ?? start ?? 0
        set[uid] = from
        told[uid] = from
        return canceled.updateValue(from, forKey: uid) != from
    }
    mutating func set(_ uid: String, _ start: Double) {
        if let old = set.updateValue(start, forKey: uid), old != start { before[uid] = ((before[uid] ?? []).filter { $0 != old } + [old]).suffix(8) }
    }
    /// A match that moved may be listed under another id.
    mutating func move(_ uid: String, to new: String) {
        set[new] = set.removeValue(forKey: uid)
        told[new] = told.removeValue(forKey: uid)
        canceled[new] = canceled.removeValue(forKey: uid)
        before[new] = before.removeValue(forKey: uid)
        if heard.remove(uid) != nil { heard.insert(new) }
    }

    /// `old`: the start to go by when none was noted.
    func isAnotherDay(_ uid: String, _ start: Double, old: Double?) -> Bool {
        (set[uid] ?? old).map { start - $0 >= Self.anotherDay } ?? false
    }
    /// True once for each start that is given up.
    mutating func isNews(_ uid: String, from start: Double?) -> Bool {
        let from = set[uid] ?? start ?? 0
        set[uid] = from
        guard told[uid] != from else { return false }
        told[uid] = from
        return true
    }
    /// Several answers as one. The coming games may be an older answer than the day's, still with a start from before a game was called
    /// off: an earlier start counts only when its own answer has the game as called off too. Its new start may be off as well: the last one counts.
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
    /// A game that is listed as postponed at `old` and to be played at `start`: whether that is its new start, and not from an older list.
    /// The one its reminder was set for is.
    func isNew(_ uid: String, _ start: Double, postponed old: Double) -> Bool {
        start > old || (start < old && set[uid].map { $0 == start || before[uid]?.contains(start) != true } ?? false)
    }
    /// A start that is given up with the new one known: a list that has only that one is old from now on.
    mutating func giveUp(_ uid: String, _ start: Double) { told[uid] = start }
    /// `start` is the one that was told, while the reminder has gone on to a newer one.
    func isOld(_ uid: String, _ start: Double?) -> Bool {
        guard let start, let told = told[uid], let set = set[uid] else { return false }
        return abs(start - told) < abs(start - set)
    }
}

/// The choices for one game, for a menu: how long before, or no reminder.
struct SportsReminderChoices: View {
    let game: SportsGame

    var body: some View {
        let reminders = SportsReminders.shared
        let on = reminders.isSet(game)
        let open = !game.timeSet ? [] : SportsReminderLead.allCases.filter { lead in (game.start?.timeIntervalSinceNow ?? 0) > lead.seconds + 60 }
        ForEach(open) { lead in
            Button { Task { await reminders.set(game, lead: lead) } } label: {
                if on, reminders.lead(for: game.uid) == lead { Label(lead.name, systemImage: "checkmark") } else { Text(lead.name) }
            }
        }
        if open.isEmpty, !on { Button(game.timeSet ? "When it starts" : "On the day, at 9:00") { Task { await reminders.set(game, lead: .five) } } }
        if on { Button("Cancel reminder", systemImage: "bell.slash", role: .destructive) { Task { await reminders.toggle(game) } } }
    }
}

/// "Remind me", with the lead time picked from its menu.
struct SportsReminderButton: View {
    let game: SportsGame

    var body: some View {
        let on = SportsReminders.shared.isSet(game)
        Menu { SportsReminderChoices(game: game) } label: {
            PillLabel(title: on ? "Reminder on" : "Remind me", symbol: on ? "bell.fill" : "bell", points: 15)
        }
        .buttonStyle(GlassPillStyle())
        .accessibilityValue(on && game.timeSet ? SportsReminders.shared.lead(for: game.uid).name : "")
    }
}
