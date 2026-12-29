import SwiftUI

/// What the front page of Sports shows, worked out from the scores without drawing anything.
struct SportsFront {
    /// What stands in the place of the big picture.
    enum Top: Equatable { case loading, picture, offline, empty }

    var lead: SportsPageItem?
    var top: Top
    var live: [SportsGame]
    /// The rest of today, without what is in the big picture.
    var later: [SportsGame]
    var finished: [SportsGame]
    var coming: [SportsPageItem]
    var mine: [SportsGame]
    var summary: SportsPage.Summary
    /// Ways to go on when the followed sports have little to say, so the page is never bare.
    var showsStarters: Bool

    init(today: [SportsGame], upcoming: [SportsGame], events: [SportsSkatingEvent], hasLoaded: Bool, failed: Bool, hasTeams: Bool,
         follows: (SportsGame) -> Bool, now: Date = Date(), calendar: Calendar = .current) {
        // The board only counts as loaded once a feed answered; without internet none ever does.
        let hasLoaded = hasLoaded || failed
        let lead = hasLoaded ? SportsPage.lead(today: today, upcoming: upcoming, events: events, follows: follows, now: now, calendar: calendar) : nil
        let day = SportsDayTimeline(SportsFightCards.collapsed(today), now: now)
        self.lead = lead
        top = !hasLoaded ? .loading : lead != nil ? .picture : failed ? .offline : .empty
        live = SportsPage.live(today, follows: follows, lead: lead)
        later = (day.later + day.anytime).filter { $0.uid != lead?.id }
        finished = day.earlier
        coming = hasLoaded ? SportsPage.coming(upcoming, events: events, lead: lead, now: now, calendar: calendar) : []
        mine = Array((today + upcoming).filter { $0.state == .pre && !$0.postponed && !$0.canceled && ($0.start ?? .distantPast) > now && follows($0) }.sorted { $0.startMs < $1.startMs }.prefix(6))
        summary = SportsPage.summary(today: today, upcoming: upcoming, events: events, now: now, calendar: calendar)
        showsStarters = hasLoaded && (!hasTeams || lead == nil)
    }

    /// Everything that is on, for the tab of its own: your teams first.
    static func allLive(_ today: [SportsGame], follows: (SportsGame) -> Bool) -> [SportsGame] {
        let live = SportsFightCards.collapsed(today.filter(\.isLive))
        return live.filter(follows) + live.filter { !follows($0) }
    }

    static let laterLimit = 6
    /// A long day is cut short, but never in the middle of a followed team's games.
    func shortLater(follows: (SportsGame) -> Bool) -> [SportsGame] { SportsDayTimeline.short(later, limit: Self.laterLimit, keeps: follows) }

}

/// The short name of a side: "Lakers", not "Los Angeles Lakers". The feed gives only the whole name and the letters.
enum SportsNick {
    static func of(_ side: SportsSide, league: String) -> String { SportsPage.nickname(side, league: league) }
    static func of(_ name: String, league: String) -> String { of(SportsSide(id: "", name: name, score: ""), league: league) }

    /// For half a tile: a long name gives way to its letters.
    static func short(_ side: SportsSide, league: String) -> String {
        let name = of(side, league: league)
        return name.count > 10 && !side.abbr.isEmpty ? side.abbr : name
    }

    /// "Seattle Seahawks at San Francisco 49ers"
    static func long(_ game: SportsGame) -> String { game.isNamedEvent || game.away.name.isEmpty ? title(game) : "\(game.away.name) at \(game.home.name)" }

    static func title(_ game: SportsGame) -> String {
        if game.isNamedEvent, let name = game.context?.name { return name }
        if game.away.name.isEmpty { return game.home.name.isEmpty ? game.title : game.home.name }
        return "\(of(game.away, league: game.league)) at \(of(game.home, league: game.league))"
    }
}

/// Well-known teams to start with, in their own colors. The rest are one press away.
enum SportsFirstTeams {
    struct Offer: Identifiable { var team: SportsTeam; var hex: String; var id: String { team.uid } }

    static let all: [Offer] = [
        offer("NBA", "13", "Los Angeles Lakers", "LAL", "nba/500/lal", "552583"),
        offer("NFL", "12", "Kansas City Chiefs", "KC", "nfl/500/kc", "e31837"),
        offer("EPL", "359", "Arsenal", "ARS", "soccer/500/359", "e20520"),
        offer("NHL", "1", "Boston Bruins", "BOS", "nhl/500/bos", "fdb71a"),
        offer("EPL", "382", "Manchester City", "MNC", "soccer/500/382", "99c5ea"),
        offer("NFL", "26", "Seattle Seahawks", "SEA", "nfl/500/sea", "002a5c"),
        offer("BUNDESLIGA", "124", "Borussia Dortmund", "DOR", "soccer/500/124", "fdee00"),
        offer("NBA", "9", "Golden State Warriors", "GS", "nba/500/gs", "fdb927"),
    ]

    /// Teams of the leagues somebody follows, and of no others.
    static func offered(_ leagues: [SportsLeague]) -> [Offer] { SportsToday.offers(all, league: { $0.team.leagueKey }, followed: leagues) }

    private static func offer(_ league: String, _ id: String, _ name: String, _ abbr: String, _ logo: String, _ hex: String) -> Offer {
        Offer(team: SportsTeam(id: id, leagueKey: league, group: SportsLeagueCatalog.league(key: league)?.group ?? "", name: name, abbr: abbr,
                               logo: "https://a.espncdn.com/i/teamlogos/\(logo).png"), hex: hex)
    }
}

extension SportsGame {
    var channel: String? { SportsFormat.broadcasts(self, limit: 1) }
    /// "NBA · ABC"
    var whereText: String { [leagueDef?.name ?? league, channel].compactMap { $0?.nilIfEmpty }.joined(separator: " · ") }
}

extension SportsSkatingEvent {
    /// "Bormio, Italy"
    var place: String { [city, Locale(identifier: "en_US").localizedString(forRegionCode: country) ?? country].filter { !$0.isEmpty }.joined(separator: ", ") }
}

extension SportsTeamPaint {
    var color: Color { SportsRGB(hex: hex)?.color ?? Color(white: 0.18) }
    var ink: Color { hasWhiteText ? .white : .black }
}
