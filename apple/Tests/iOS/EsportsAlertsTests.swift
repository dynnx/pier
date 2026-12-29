import UserNotifications
import XCTest
@testable import Harbor

/// Someone who follows only esports never sees the Sports page, which used to be the only one that sets the team alerts again.
@MainActor
final class EsportsAlertsTests: XCTestCase {
    private func match(_ id: String) -> SportsEsportsMatch {
        SportsEsportsMatch(matchID: id, title: .lol, state: .upcoming, start: Date(timeIntervalSince1970: 1_790_000_000), eventID: "1", eventName: "Harbor Cup", teams: [], sourceURL: "")
    }

    /// The real queue, with the matches as the feed gives them. The season hasn't answered yet.
    private func following(_ title: SportsEsportsTitle = .lol, _ work: (HeldAlerts, SportsReminders, SportsEsportsClub) async -> Void) async {
        let alerts = HeldAlerts(), reminders = SportsReminders.shared, esports = SportsEsportsStore.shared, settings = SportsSettings.shared
        let club = SportsEsportsClub(title: title, name: "Harbor Gulls"), titles = settings.esportsTitles
        let ask = SportsBoardStore.shared.askEsports, askSeason = esports.askSeason
        reminders.queue = alerts
        settings.esportsTitles = [title.rawValue]
        await feed([], title)
        await season([], full: false)
        if !esports.follows(club) { esports.toggle(club) }
        await reminders.setFollowsTeams(true)
        await work(alerts, reminders, club)
        esports.toggle(club)
        await reminders.setFollowsTeams(false)
        await feed([], title)
        await season([], full: false)
        SportsBoardStore.shared.askEsports = ask
        esports.askSeason = askSeason
        settings.esportsTitles = titles
        reminders.queue = nil
    }
    private func match(_ id: String, _ title: SportsEsportsTitle, in hours: Double = 24, of name: String = "Harbor Gulls") -> SportsEsportsMatch {
        SportsEsportsMatch(matchID: id, title: title, state: .upcoming, start: Date() + hours * 3600, eventID: "1", eventName: "Harbor Cup",
                           teams: [SportsEsportsTeam(id: "1", name: name), SportsEsportsTeam(id: "2", name: "Pine Foxes")], sourceURL: "")
    }
    private func feed(_ ids: [String], _ title: SportsEsportsTitle = .lol, partial: Bool = false) async {
        let matches = ids.map { match($0, title) }
        SportsBoardStore.shared.askEsports = { SportsEsportsFeed(title: $0, matches: matches, partial: partial, fetchedAt: Date()) }
        await SportsBoardStore.shared.refreshEsports()
    }
    private func feedFails() async {
        SportsBoardStore.shared.askEsports = { _ in throw URLError(.timedOut) }
        await SportsBoardStore.shared.refreshEsports()
    }
    /// League of Legends' season. A match of other teams is always in it, as an empty one counts as no answer.
    private func season(_ ids: [String], full: Bool) async {
        let matches = ids.map { match($0, .lol) } + [match("other", .lol, of: "Reef Herons")]
        SportsEsportsStore.shared.askSeason = { _ in (matches, full) }
        await SportsEsportsStore.shared.loadSeason(.lol, force: true)
    }

    func testAMatchThatComesLaterGetsItsAlertToo() async {
        await following { alerts, reminders, _ in
            await feed(["1"])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.lol:1"])
            await feed(["1", "2"])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.lol:1", "harbor.sports.lol:2"])
        }
    }

    /// Switched off in Customize Sports, its team is still followed.
    func testAGameThatIsSwitchedOffGoesQuiet() async {
        await following { alerts, reminders, _ in
            await feed(["1", "2"])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2)
            SportsSettings.shared.esportsTitles = ["valorant"]
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, [])
            SportsSettings.shared.esportsTitles = ["lol"]
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2, "back on")
        }
    }

    // MARK: Moved and called off

    /// Rainbow Six, Overwatch and Call of Duty matches carry their start in their id, so a moved one is a new one.
    func testAMovedMatchLeavesNoOldAlert() async {
        await following(.r6) { alerts, reminders, _ in
            await feed(["1000-Harbor Gulls-Pine Foxes"], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.r6:1000-Harbor Gulls-Pine Foxes"])
            await feed(["4600-Harbor Gulls-Pine Foxes"], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.r6:4600-Harbor Gulls-Pine Foxes"])
        }
    }

    func testAMatchThatIsCalledOffGoesQuiet() async {
        await following(.cs2) { alerts, reminders, _ in
            await feed(["1", "2"], .cs2)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2)
            await feed(["2"], .cs2)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.cs2:2"])
        }
    }

    /// A match as the wiki's page gives it: start and teams are its id.
    private func wiki(_ title: SportsEsportsTitle, in hours: Double, of name: String = "Harbor Gulls", against other: String = "Pine Foxes") -> SportsEsportsMatch {
        let stamp = Int(Date().timeIntervalSince1970 + hours * 3600)
        func side(_ name: String) -> String { #"<div class="match-ticker-card__opponent"><div class="team-name">\#(name)</div>"# }
        let card = #"<div class="match-ticker-card" data-match-timestamp="\#(stamp)">\#(side(name))\#(side(other))<span class="match-ticker-card-tournament-name"><a href="/cup">Harbor Cup</a></span>"#
        return SportsEsportsClient.liquipedia(html: card, title: title)[0]
    }
    private func feed(_ matches: [SportsEsportsMatch], partial: Bool = false) async {
        SportsBoardStore.shared.askEsports = { SportsEsportsFeed(title: $0, matches: matches, partial: partial, fetchedAt: Date()) }
        await SportsBoardStore.shared.refreshEsports()
    }
    private func ids(_ matches: SportsEsportsMatch...) -> [String] { matches.map { "harbor.sports." + $0.id }.sorted() }

    /// Bo3.gg refuses and the wiki steps in. Its list counts as one that came in part.
    func testWhileTheWikiStepsInMovedAndCalledOffMatchesGoToo() async {
        await following(.cs2) { alerts, reminders, _ in
            let first = wiki(.cs2, in: 24), moved = wiki(.cs2, in: 27), other = wiki(.cs2, in: 40, against: "Reef Herons")
            await feed([first, other], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(first, other))
            await feed([moved, other], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(moved, other), "moved")
            await feed([moved], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(moved), "called off")
            await feed([], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(moved), "an empty page says nothing")
        }
    }

    /// The same match has a number on Bo3.gg. One the wiki doesn't have keeps its alert.
    func testAMatchHasOneAlertWhicheverSiteListsIt() async {
        await following(.cs2) { alerts, reminders, _ in
            let numbered = match("7", .cs2, in: 24), only = SportsEsportsMatch(matchID: "8", title: .cs2, state: .upcoming, start: Date() + 30 * 3600, eventID: "1", eventName: "", teams: [SportsEsportsTeam(id: "1", name: "Harbor Gulls"), SportsEsportsTeam(id: "3", name: "Reef Herons")], sourceURL: "")
            await feed([numbered, only])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(numbered, only))
            let listed = wiki(.cs2, in: 26, of: "Pine Foxes", against: "Harbor Gulls")
            await feed([listed], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(listed, only))
            await feed([numbered], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(numbered, only), "Bo3.gg is back in part")
        }
    }

    // MARK: Picked by hand

    /// No team is followed: only the bells that were tapped.
    private func picking(_ title: SportsEsportsTitle, _ work: (HeldAlerts, SportsReminders) async -> Void) async {
        await following(title) { alerts, reminders, club in
            SportsEsportsStore.shared.toggle(club)
            await work(alerts, reminders)
            for uid in reminders.picked {
                let parts = uid.split(separator: ":", maxSplits: 1).map(String.init)
                if let game = SportsEsportsTitle(rawValue: parts[0]) { await reminders.toggle(match(parts[1], game)) }
            }
            SportsEsportsStore.shared.toggle(club)
        }
    }
    private func hour(_ alerts: HeldAlerts, _ match: SportsEsportsMatch) -> Date? { (alerts.held["harbor.sports." + match.id]?.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() }

    func testAPickedMatchThatMovesTakesItsAlertAlong() async {
        for title in [SportsEsportsTitle.r6, .overwatch, .cod, .cs2] {
            await picking(title) { alerts, reminders in
                let first = wiki(title, in: 48), moved = wiki(title, in: 51), later = wiki(title, in: 200), other = wiki(title, in: 60, against: "Reef Herons")
                await feed([first, later, other], partial: title == .cs2)
                await reminders.toggle(first)
                await feed([moved, later, other], partial: title == .cs2)
                await reminders.sync([])
                XCTAssertEqual(alerts.ids, ids(moved), title.rawValue)
                XCTAssertEqual(reminders.isSet(moved), true)
                XCTAssertEqual(reminders.isSet(first), false)
                XCTAssertEqual(hour(alerts, moved)?.timeIntervalSince(moved.start) ?? 0, -reminders.defaultLead.seconds, accuracy: 60)
            }
        }
    }

    /// BUG 530: the wiki gives a match that moves another id.
    func testAPickedMatchPutOffToAnotherDayIsToldOnce() async {
        await picking(.r6) { alerts, reminders in
            let first = wiki(.r6, in: 48), later = wiki(.r6, in: 51), nextDay = wiki(.r6, in: 69)
            func told() -> [String] { alerts.held.values.filter { $0.trigger == nil }.map { $0.content.title + ": " + $0.content.body } }
            await feed([first])
            await reminders.toggle(first)
            await feed([later])
            await reminders.sync([])
            XCTAssertEqual(told(), [], "three hours later is only later")
            await feed([nextDay])
            for _ in 1...2 { await reminders.sync([]) }
            XCTAssertEqual(told(), ["Harbor Gulls vs Pine Foxes: Postponed to \(nextDay.start.formatted(.dateTime.weekday().month().day().hour().minute())) · \(SportsEsportsTitle.r6.name)"])
            XCTAssertEqual(hour(alerts, nextDay)?.timeIntervalSince(nextDay.start) ?? 0, -reminders.defaultLead.seconds, accuracy: 60)
        }
    }

    /// BUG 519, on: it went over to the next match of the same teams, which nobody had picked.
    func testAPickedMatchNeverBecomesTheTeamsNextOne() async {
        for title in [SportsEsportsTitle.r6, .cs2] {
            let other = wiki(title, in: 50, against: "Reef Herons"), later = wiki(title, in: 144), soon = wiki(title, in: 60)
            // It has begun, and the list no longer shows it.
            await picking(title) { alerts, reminders in
                let begun = wiki(title, in: -1)
                await feed([begun, other], partial: title == .cs2)
                await reminders.toggle(begun)
                for next in [later, wiki(title, in: 5)] {
                    await feed([next, other], partial: title == .cs2)
                    await reminders.sync([])
                    XCTAssertEqual(alerts.ids, [], title.rawValue)
                    XCTAssertFalse(reminders.isSet(next))
                }
            }
            // Called off, with the next one listed beside it all along.
            await picking(title) { alerts, reminders in
                let first = wiki(title, in: 48)
                await feed([first, soon, other], partial: title == .cs2)
                await reminders.toggle(first)
                await feed([soon, other], partial: title == .cs2)
                await reminders.sync([])
                XCTAssertEqual(alerts.ids, [], title.rawValue)
                XCTAssertFalse(reminders.isSet(soon))
            }
            // It moved behind the other one of that day.
            await picking(title) { alerts, reminders in
                let first = wiki(title, in: 48), other = wiki(title, in: 52), moved = wiki(title, in: 56)
                await feed([first, other], partial: title == .cs2)
                await reminders.toggle(first)
                await feed([other, moved], partial: title == .cs2)
                await reminders.sync([])
                XCTAssertEqual(alerts.ids, ids(moved), title.rawValue)
                XCTAssertFalse(reminders.isSet(other))
            }
            // Called off, and one six days on is new.
            await picking(title) { alerts, reminders in
                let first = wiki(title, in: 20)
                await feed([first, other], partial: title == .cs2)
                await reminders.toggle(first)
                await feed([later, other], partial: title == .cs2)
                await reminders.sync([])
                XCTAssertEqual(alerts.ids, [], title.rawValue)
                XCTAssertFalse(reminders.isSet(later))
            }
        }
    }

    func testAPickedMatchThatIsCalledOffGoesQuietAndComesBack() async {
        await picking(.r6) { alerts, reminders in
            let first = wiki(.r6, in: 48), other = wiki(.r6, in: 60, against: "Reef Herons")
            await feed([first, other])
            await reminders.toggle(first)
            await feed([])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(first), "an empty page says nothing")
            await feed([other])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, [])
            await feed([first, other])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(first), "on again")
        }
        await picking(.rocketleague) { alerts, reminders in
            let first = match("a", .rocketleague)
            await feed([first, match("b", .rocketleague)])
            await reminders.toggle(first)
            await feed([match("b", .rocketleague)], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(first), "in part")
            await feed([match("b", .rocketleague)])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, [])
        }
    }

    /// The bell stays on when its game is switched off in Customize Sports: nothing is known about the match then.
    func testAPickedMatchOfAGameThatIsSwitchedOffKeepsItsAlert() async {
        await picking(.r6) { alerts, reminders in
            let first = wiki(.r6, in: 48)
            await feed([first])
            await reminders.toggle(first)
            SportsSettings.shared.esportsTitles = ["valorant"]
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(first))
        }
    }

    /// Bo3.gg lists two days, the wiki weeks. A match picked on the wiki's list for next week isn't called off.
    func testAPickedMatchOutlivesTheChangeOfSites() async {
        await picking(.cs2) { alerts, reminders in
            let far = wiki(.cs2, in: 150), near = match("5", .cs2, in: 24)
            await feed([far], partial: true)
            await reminders.toggle(far)
            await feed([near])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(far), "tomorrow's match of the same teams is another one")
            let numbered = match("9", .cs2, in: 149)
            await feed([near, numbered])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(numbered))
            await feed([far], partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ids(far), "and back")
        }
    }

    /// Riot's day feed leaves out most of the season, so both have to answer.
    func testARiotMatchGoesOnlyOnceTheSeasonIsThereToo() async {
        await following { alerts, reminders, _ in
            await season(["1", "2"], full: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.lol:1", "harbor.sports.lol:2"])
            await season([], full: false)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2, "a season that came in part")
            await season(["2"], full: true)
            await feedFails()
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2, "no day feed")
            await feed([])
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.lol:2"])
        }
    }

    /// Following only esports: nothing else on the board, and the feed is all there is to go by.
    func testAFeedThatFailsOrComesInPartTakesNothingBack() async {
        await following(.r6) { alerts, reminders, _ in
            await feed(["1", "2"], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2)
            await feed(["2"], .r6, partial: true)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2, "in part")
            await feedFails()
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2, "no answer")
            await feed(["2"], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.r6:2"], "in full again")
        }
    }

    /// A page that changed its layout reads as one without matches.
    func testAnEmptyFeedTakesNothingBack() async {
        await following(.r6) { alerts, reminders, _ in
            await feed(["1", "2"], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids.count, 2)
            await feed([], .r6)
            await reminders.sync([])
            XCTAssertEqual(alerts.ids, ["harbor.sports.r6:1", "harbor.sports.r6:2"])
        }
    }

    func testTheAlertsAreSetAgainWhenMatchesArrive() {
        let team = SportsEsportsClub(title: .lol, name: "Harbor Gulls")
        let first = SportsEsportsStore.alertsMark(teams: [team], seasons: [:], feedsAt: nil)
        let feeds = SportsEsportsStore.alertsMark(teams: [team], seasons: [:], feedsAt: Date(timeIntervalSince1970: 1_789_000_000))
        let season = SportsEsportsStore.alertsMark(teams: [team], seasons: [.lol: [match("1"), match("2")]], feedsAt: Date(timeIntervalSince1970: 1_789_000_000))
        XCTAssertEqual(Set([first, feeds, season]).count, 3)
        XCTAssertEqual(season, SportsEsportsStore.alertsMark(teams: [team], seasons: [.lol: [match("1"), match("2")]], feedsAt: Date(timeIntervalSince1970: 1_789_000_000)))
    }
}
