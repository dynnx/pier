import SwiftUI

/// The Sports room: one big picture, what is live, the rest of the day, your teams and what is coming, in the teams' and sports'
/// own colors, as on the computers. It refreshes while the room is on screen. Everything shown is what the score feeds returned.
struct SportsRoomView: View {
    @State private var board = SportsBoardStore.shared
    @State private var favorites = SportsFavoritesStore.shared
    /// Selected sport group key, "esports", or nil for everything.
    @State private var chosenGroup: String?
    /// With only esports picked, the room is the esports hub.
    private var onlyEsports: Bool { favorites.leagues.isEmpty && !board.esportsTitles.isEmpty }
    private var group: String? {
        get { onlyEsports ? Self.esportsKey : chosenGroup }
        nonmutating set { chosenGroup = newValue }
    }
    /// Selected league key inside the group.
    @State private var leagueKey: String?
    enum Tab { case forYou, live, explore }
    @State private var tab = Tab.forYou
    @State private var showsAllLater = false
    @State private var showsFinished = false
    @State private var showsAllComing = false
    @FocusState private var isOnMain: Bool
    @FocusState private var isOnFirstTab: Bool
    /// The remote goes to the main button once, when there is one.
    @State private var hasAimed = false
    @State private var home = SportsHomeStore.shared
    /// Stays up after the first pick until "Done", so several teams can be chosen.
    @State private var picking = SportsFavoritesStore.shared.teams.isEmpty

    @Environment(\.navigate) private var navigate
    @Environment(\.theme) private var theme

    init() {}

    /// The game chosen inside Esports, or nil for all of them.
    @State private var esportsTitle: SportsEsportsTitle?
    @State private var esports = SportsEsportsStore.shared
    @State private var race = SportsTitleRace.shared
    /// The table was asked for although it gives a result away.
    @State private var titleAsked: String?

    private static let esportsKey = "esports"

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Metrics.rowSpacing) {
                if favorites.needsSetup {
                    SportsSetupView { picking = true }.padding(.top, Studio.on ? 100 + StudioMenu.headroom : 130 + StudioMenu.headroom / 2)
                } else {
                    header
                    content
                }
            }
            .padding(.bottom, 100)
        }
        .defaultFocus($isOnMain, true, priority: .userInitiated)
        // The scores come a moment after the page, when the remote is on the first tab already. Somebody who has moved on stays there.
        .task(id: board.hasLoaded || board.failure != nil) {
            guard board.hasLoaded || board.failure != nil, !hasAimed else { return }
            // The button can take a moment to be drawn, and until then it can't be reached.
            for attempt in 0..<20 {
                try? await Task.sleep(for: .milliseconds(150))
                guard !Task.isCancelled else { return }
                if isOnMain || (!isOnFirstTab && attempt > 3) { break }
                if isOnFirstTab { isOnMain = true }
            }
            hasAimed = true
        }
        .ignoresSafeArea(edges: .top)
        .environment(\.steadyRows, true)
        .task(id: favorites.leagueKeys) { await board.autoRefresh() }
        .task { await board.autoRefreshEsports() }
        .task(id: "\(followsF1)|\(board.updatedAt?.timeIntervalSince1970 ?? 0)") { if followsF1 { await race.load() } }
        .task(id: "\(board.hasLoaded)|\(favorites.teams.count)|\(favorites.leagueKeys.count)|\(favorites.showsOnlyMine)") {
            guard board.hasLoaded else { return }
            while !Task.isCancelled {
                await home.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        #if DEBUG
        .task { await openTestPage() }
        #endif
        .task(id: group == Self.esportsKey ? board.esportsTitles : []) {
            if group == Self.esportsKey { await esports.keepFresh(board.esportsTitles) }
        }
        .task(id: esports.teams.map(\.id)) {
            for title in Set(esports.teams.map(\.title)) { await esports.loadRanking(title); await esports.loadSeason(title) }
            if esports.teams.isEmpty { for title in board.esportsTitles { await esports.loadRanking(title) } }
        }
        .task(id: "\(board.hasLoaded)|\(board.live.map(\.uid).sorted().joined())") {
            guard board.hasLoaded else { return }
            await home.refreshChannels()
        }
    }

    #if DEBUG
    /// `HARBOR_SPORTS_PAGE=esports`, `ranking:lol`, `team:valorant:LOUD`, `match:valorant:last`, `event:valorant`, `schedule:valorant` or `picker` opens that page on launch.
    private func openTestPage() async {
        guard let page = ProcessInfo.processInfo.environment["HARBOR_SPORTS_PAGE"]?.split(separator: ":").map(String.init), let kind = page.first else { return }
        let title = page.count > 1 ? SportsEsportsTitle(rawValue: page[1]) ?? .valorant : .valorant
        if kind != "manage" { group = Self.esportsKey }
        if page.count > 1 { esportsTitle = title }
        switch kind {
        case "manage": navigate(SportsRoutes.manage)
        case "ranking": navigate(SportsRoutes.esportsRanking(title))
        case "schedule": navigate(SportsRoutes.esportsSchedule(title))
        case "picker": navigate(SportsRoutes.esportsPicker(title))
        case "team": await esports.loadRanking(title); navigate(SportsRoutes.esportsTeam(esports.filled(SportsEsportsClub(title: title, name: page.last ?? ""))))
        case "event": await esports.loadEvents(title); if let event = esports.events[title]?.first(where: \.isOver) { navigate(SportsRoutes.esportsEvent(event)) }
        case "match":
            await board.refreshEsports(); await esports.loadSeason(title)
            if let match = page.last == "next" ? esports.upcoming(title).first : esports.recent(title).first { navigate(SportsRoutes.esports(match)) }
        default: break
        }
    }
    #endif

    // MARK: Selection

    private var followedLeagues: [SportsLeague] { favorites.leagues }

    private var groups: [SportsLeagueGroup] {
        let used = Set(followedLeagues.map(\.group))
        return SportsLeagueCatalog.groups.filter { used.contains($0.key) }
    }

    private var leaguesInGroup: [SportsLeague] {
        guard let group, group != Self.esportsKey else { return [] }
        return followedLeagues.filter { $0.group == group }
    }

    private var selectedLeague: SportsLeague? {
        leagueKey.flatMap { key in leaguesInGroup.first { $0.key == key } }
    }

    private func visible(_ games: [SportsGame]) -> [SportsGame] {
        if group == Self.esportsKey || pickedCalendar != nil { return [] }
        if let league = selectedLeague { return games.filter { $0.league == league.tag } }
        if let group { return games.filter { $0.group == group } }
        return games
    }

    /// A sport with only a calendar, picked under "Your sports".
    private var pickedCalendar: SportsCalendarSport? { SportsCalendarSport.allCases.first { $0.groupKey == group } }

    /// The season's dates of the calendars this viewer follows, or of the one picked.
    private var events: [SportsSkatingEvent] {
        if let pickedCalendar { return SportsSkating.events(pickedCalendar) }
        return group == nil ? favorites.watchedCalendars.flatMap { SportsSkating.events($0) } : []
    }

    private var showsEsports: Bool { (group == nil || group == Self.esportsKey) && !board.esportsTitles.isEmpty }

    private var front: SportsFront {
        SportsFront(today: favorites.wanted(visible(board.today)), upcoming: favorites.wanted(visible(board.upcoming)), events: events, hasLoaded: board.hasLoaded, failed: board.failure != nil,
                    hasTeams: !favorites.teams.isEmpty, follows: favorites.involvesFollowedTeam)
    }

    private var followsF1: Bool { favorites.leagues.contains { $0.tag == "F1" } }

    /// Finished events, without their results.
    private var missed: [SportsGame] {
        SportsToday.missed(favorites.wanted(visible(board.today)) + favorites.wanted(visible(board.yesterday)), follows: favorites.involvesFollowedTeam)
    }

    /// The championship, and whether showing it would give away a race that is still covered.
    private var title: (race: SportsTitleRace.Shown, isHidden: Bool) {
        guard followsF1, group == nil || group == "motorsport", leagueKey == nil || selectedLeague?.tag == "F1" else { return (.init(), false) }
        let shown = race.shown(live: board.today.first { $0.league == "F1" && $0.isLive }, now: Date())
        return (shown, SportsSettings.shared.hidesScores || (!shown.isCounting && (shown.isFresh || missed.contains { $0.league == "F1" })))
    }

    /// Esports stand among the games only on the page of everything.
    private var liveMatches: [SportsEsportsMatch] {
        guard group == nil, favorites.shows(.esports), showsEsports else { return [] }
        return esports.live(nil).filter { !favorites.showsOnlyMine || esports.follows($0) }
    }

    private func aside(_ lead: SportsPageItem, _ front: SportsFront) -> SportsToday.Aside? {
        let shows = if case .game(let game) = lead { SportsSettings.shared.shows(game) } else { true }
        let title = title
        return SportsToday.aside(lead, shows: shows, race: title.race.rows, year: title.race.year, hidesTable: title.isHidden, today: favorites.wanted(visible(board.today)), upcoming: favorites.wanted(visible(board.upcoming)))
    }

    private func open(_ item: SportsOnNow) {
        switch item { case .item(let item): open(item); case .match(let match): navigate(SportsRoutes.esports(match)) }
    }

    private func open(_ game: SportsGame) {
        favorites.noteOpened(leagueKey: game.leagueDef?.key)
        navigate(SportsRoutes.open(game))
    }
    private func open(_ item: SportsPageItem) {
        switch item { case .game(let game): open(game); case .event(let event): navigate(SportsRoutes.calendar(event.discipline.sport)) }
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 16) {
                Text("Sports").font(.studioTitle(48)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 20)
                Button(SportsSettings.shared.hidesScores ? "Scores hidden" : "Hide scores") { SportsSettings.shared.hidesScores.toggle() }
                    .buttonStyle(.studio(SportsSettings.shared.hidesScores ? .primary : .secondary, size: .small))
                sportsMenu
                Button("Personalize") { navigate(SportsRoutes.manage) }.buttonStyle(.studio(.secondary, size: .small))
                StudioIconButton(symbol: "arrow.clockwise", label: "Refresh the scores", size: 50) { Task { await board.refresh(force: true) } }
            }
            .focusSection()
            SportsTabs(tabs: [("forYou", "For you"), ("live", "Live now"), ("schedule", "Schedule"), ("explore", "Explore sports"), ("events", "Your events")],
                       selected: tab == .forYou ? "forYou" : tab == .live ? "live" : "explore", isOnFirst: $isOnFirstTab) { picked in
                switch picked {
                case "schedule": navigate(SportsRoutes.schedule)
                case "events": navigate(SportsRoutes.events)
                default: tab = picked == "live" ? .live : picked == "explore" ? .explore : .forYou
                }
            }
            if tab != .explore, leaguesInGroup.count > 1 { leagueChips }
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.top, StudioMenu.titleTop(classicBar: 90) - 30)
        .padding(.bottom, -Metrics.rowSpacing + 26)
    }

    /// All sports, or one of them at a time.
    private var sportsMenu: some View {
        Menu {
            if !onlyEsports { pick("All your sports", nil) }
            ForEach(groups) { pick(SportsExploreTiles.name($0), $0.key) }
            ForEach(favorites.watchedCalendars, id: \.self) { pick($0.title, $0.groupKey) }
            if !board.esportsTitles.isEmpty { pick("Esports", Self.esportsKey) }
            Button("Explore all sports") { tab = .explore }
        } label: {
            HStack(spacing: 10) { Text(groupName ?? "Your sports"); Image(systemName: "chevron.down").font(.system(size: 16, weight: .semibold)) }
        }
        .menuStyle(.button).buttonStyle(.studio(.secondary, size: .small))
    }

    private func pick(_ name: String, _ key: String?) -> some View {
        Button { select(group: key); if tab == .explore { tab = .forYou } } label: { if group == key { Label(name, systemImage: "checkmark") } else { Text(name) } }
    }

    private var groupName: String? {
        if group == Self.esportsKey { return "Esports" }
        return pickedCalendar?.title ?? group.flatMap(SportsLeagueCatalog.group).map(SportsExploreTiles.name)
    }

    private var leagueChips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 14) {
                Chip(title: "All leagues", selected: leagueKey == nil) { leagueKey = nil }
                ForEach(leaguesInGroup) { league in Chip(title: league.name, selected: leagueKey == league.key) { leagueKey = league.key } }
            }
            .padding(.vertical, 10)
        }
        .scrollClipDisabled()
        .focusSection()
    }

    private func select(group key: String?) {
        group = key
        leagueKey = nil
        showsAllLater = false; showsFinished = false; showsAllComing = false
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if tab == .explore { explore }
        else if group == Self.esportsKey {
            SportsEsportsBanner(title: esportsTitle)
            SportsEsportsHub(board: board, title: $esportsTitle)
        } else if tab == .live { liveTab } else { forYou }
    }

    private var explore: some View {
        section("Explore sports") {
            SportsExploreTiles(groups: SportsLeagueCatalog.populatedGroups + SportsCalendarSport.allCases.map { SportsLeagueGroup(key: $0.groupKey, name: $0.title) }, pick: explore)
        }
    }

    /// A followed sport filters the page; another one opens a page of its own.
    private func explore(_ sport: SportsLeagueGroup) {
        if let calendar = SportsCalendarSport.allCases.first(where: { $0.groupKey == sport.key }) { navigate(SportsRoutes.calendar(calendar)) }
        else if sport.key == Self.esportsKey, !board.esportsTitles.isEmpty { select(group: Self.esportsKey); tab = .forYou }
        else if favorites.leagues.contains(where: { $0.group == sport.key }) { select(group: sport.key); tab = .forYou }
        else { navigate(SportsRoutes.explore(sport)) }
    }

    @ViewBuilder
    private var liveTab: some View {
        let live = SportsFront.allLive(favorites.wanted(visible(board.today)), follows: favorites.involvesFollowedTeam)
        if !live.isEmpty { SportsLiveGrid(games: live, open: open).padding(.horizontal, Metrics.gutter) }
        else if board.failure != nil { troubled(isOffline: true) }
        else if !board.hasLoaded { blank }
        else {
            StatusView(symbol: "sportscourt", title: "Nothing is live right now", message: "The schedule shows what is on next.", actionTitle: "Schedule") { navigate(SportsRoutes.schedule) }
        }
    }

    private func section<Content: View>(_ title: String, note: String? = nil, action: String? = nil, run: @escaping () -> Void = {}, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            SportsSectionHead(title: title, note: note, action: action, run: run)
            content()
        }
        .padding(.horizontal, Metrics.gutter)
    }

    private var blank: some View {
        RoundedRectangle(cornerRadius: 20, style: .continuous).fill(theme.surface).frame(height: SportsBigPicture.height).padding(.horizontal, Metrics.gutter)
            .accessibilityLabel("Loading scores")
    }

    private func troubled(isOffline: Bool) -> some View {
        VStack(alignment: .leading, spacing: 26) {
            Text(isOffline ? "The scores can't be loaded right now" : "No games to show").font(.studio(42, .semibold)).foregroundStyle(theme.ink)
            Button(isOffline ? "Try again" : "Choose your sports") { if isOffline { Task { await board.refresh(force: true) } } else { navigate(SportsRoutes.manage) } }
                .buttonStyle(.studio(.primary)).focused($isOnMain)
        }
        .padding(48).frame(maxWidth: .infinity, alignment: .bottomLeading).frame(height: 300, alignment: .bottomLeading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal, Metrics.gutter).focusSection()
    }

    /// The season's calendar still stands on top; the scores are what is missing.
    private var offlineNote: some View {
        HStack(spacing: 24) {
            Text("Match schedules could not be loaded.").font(.studio(26)).foregroundStyle(theme.inkMuted)
            Button("Try again") { Task { await board.refresh(force: true) } }.buttonStyle(.studio(.secondary, size: .small))
        }
        .padding(.horizontal, Metrics.gutter).focusSection()
    }

    private func summaryLine(_ front: SportsFront) -> some View {
        let next = front.mine.first { $0.uid != front.lead?.id }
        let second = SportsPage.second(front.summary) ?? next.map { "Next for you: \(SportsNick.long($0)), \(SportsFormat.status($0))" }
        return (Text(SportsPage.first(front.summary)).fontWeight(.semibold).foregroundStyle(theme.ink) + Text(second.map { " · \($0)" } ?? "").foregroundStyle(theme.inkMuted))
            .font(.studio(29)).lineLimit(1).minimumScaleFactor(0.7)
    }

    @ViewBuilder
    private var forYou: some View {
        let front = front
        VStack(alignment: .leading, spacing: 18) {
            if front.top != .loading, front.top != .offline { summaryLine(front).padding(.horizontal, Metrics.gutter) }
            switch front.top {
            case .loading: blank
            case .offline: troubled(isOffline: true)
            case .empty: troubled(isOffline: false)
            case .picture: if let lead = front.lead { SportsBigPicture(item: lead, aside: aside(lead, front), open: { open(lead) }, isOnButton: $isOnMain).padding(.horizontal, Metrics.gutter) }
            }
            if front.top == .picture, board.failure != nil { offlineNote }
        }
        if front.top != .loading { rows(front) }
    }

    @ViewBuilder
    private func rows(_ front: SportsFront) -> some View {
        let isMain = group == nil
        let on = SportsToday.also(favorites.wanted(visible(board.today)), events: events, matches: liveMatches, lead: front.lead, follows: favorites.involvesFollowedTeam, followsMatch: esports.follows)
        if !on.isEmpty { section(SportsToday.isOn(front.lead) ? "Also on now" : "On now", action: "All live", run: { tab = .live }) { SportsAlsoOnNow(items: on, now: Date(), open: open) } }
        if isMain, favorites.shows(.watch) {
            let watchable = favorites.showsOnlyMine ? home.watchable.filter { favorites.involvesFollowedTeam($0.game) } : home.watchable
            if !watchable.isEmpty { SportsWatchRail(items: watchable) }
        }
        if !front.later.isEmpty || !front.finished.isEmpty { today(front) }
        if isMain, !favorites.teams.isEmpty { section("Your teams", action: "Edit", run: { navigate(SportsRoutes.manage) }) { SportsTeamCardGrid(teams: favorites.teams) } }
        if isMain, !esports.teams.isEmpty { SportsEsportsTeamsRail(title: nil) }
        if !front.mine.isEmpty { section("Coming up for your teams") { SportsDayList(games: front.mine, showsDay: true, open: open) } }
        if !front.coming.isEmpty { coming(front) }
        if isMain, front.showsStarters || picking {
            // Only teams of what is followed; every other sport is behind the Explore tab.
            let offers = SportsFirstTeams.offered(favorites.leagues)
            if !offers.isEmpty { section("Follow a team", note: "Its games and scores then come first here.", action: "All teams", run: { navigate(SportsRoutes.manage) }) { SportsFollowTiles(offers: offers) } }
        }
        titleRace
        if !missed.isEmpty { section("While you were away", note: "Results stay hidden until you ask.") { SportsMissedList(games: missed, open: open) } }
        if isMain { more }
        statusLine
    }

    @ViewBuilder
    private var titleRace: some View {
        let title = title, covered = title.isHidden && titleAsked != title.race.stage
        if !title.race.rows.isEmpty {
            section(title.race.isOver ? "How the title was won" : "Title race", note: title.race.isCounting ? "Formula 1, if the race ended now" : "Formula 1, \(title.race.year)",
                    action: covered ? "Show standings" : "All drivers", run: { if covered { titleAsked = title.race.stage } else { navigate(SportsRoutes.standings(leagueTag: "F1")) } }) {
                if !covered { SportsTitleTable(race: title.race) }
            }
        }
    }

    private func today(_ front: SportsFront) -> some View {
        let shown = showsAllLater ? front.later : front.shortLater(follows: favorites.involvesFollowedTeam)
        return section(front.later.isEmpty ? "Today" : "Later today", note: front.later.first?.start.map { "Next, \(SportsToday.until($0, now: Date()))" }, action: "Full schedule", run: { navigate(SportsRoutes.schedule) }) {
            if !shown.isEmpty { SportsDayList(games: shown, open: open) }
            HStack(spacing: 20) {
                if shown.count < front.later.count { SportsLinkButton(title: "Show all \(front.later.count)") { showsAllLater = true } }
                if !front.finished.isEmpty { SportsLinkButton(title: "Finished today  \(front.finished.count)", symbol: showsFinished ? "chevron.up" : "chevron.down") { showsFinished.toggle() } }
            }
            .focusSection()
            if showsFinished { SportsDayList(games: front.finished, isFinished: true, open: open) }
        }
    }

    private func coming(_ front: SportsFront) -> some View {
        // A quiet day has room for two rows.
        let first = front.live.isEmpty && front.later.isEmpty ? 8 : 4
        let action = front.coming.count > first ? (showsAllComing ? "Show fewer" : "Show all \(front.coming.count)") : nil
        return section("Coming up", action: action, run: { showsAllComing.toggle() }) {
            SportsComingGrid(items: showsAllComing ? front.coming : Array(front.coming.prefix(first)), open: open)
        }
    }

    /// The parts of the year and the rows that a viewer can switch on or off, below the page itself.
    @ViewBuilder
    private var more: some View {
        let groups = favorites.groups
        ForEach(SportsCalendarSport.allCases.filter(favorites.shouldOffer), id: \.self) { SportsCalendarOffer(sport: $0) }
        if SportsSpecials.showsChristmasGames(), groups.contains("basketball") || groups.contains("football") { SportsChristmasRail() }
        if SportsSpecials.showsPlayoffs(), groups.contains("football") { SportsPlayoffsLink() }
        if favorites.shows(.esports), showsEsports { SportsEsportsSection(board: board, showsLive: false) }
        if favorites.shows(.highlights), !SportsSettings.shared.hidesScores { SportsClipRail(title: favorites.teams.isEmpty ? "Highlights" : "Highlights for you", subtitle: "Plays right here", clips: home.clips) }
        if favorites.shows(.channels) { SportsChannelRail(channels: home.channels) }
        if favorites.shows(.news), !SportsSettings.shared.hidesScores { SportsNewsRail(articles: home.articles, title: favorites.teams.isEmpty ? "News" : "News for you") }
        if favorites.shows(.watch), home.hasChannels == false, !ParentalGate.isActive { SportsLiveTVNote().padding(.horizontal, Metrics.gutter) }
    }

    /// When the board was last refreshed, and which feeds did not answer. Always shown so stale data is never silent.
    @ViewBuilder
    private var statusLine: some View {
        HStack(spacing: 14) {
            if let updated = board.updatedAt {
                Label("Updated \(updated.formatted(date: .omitted, time: .shortened))", systemImage: "arrow.clockwise")
            }
            if board.failure != nil {
                Label("Scores could not be refreshed", systemImage: "exclamationmark.triangle")
            } else if let silent = SportsSilence.text(board.failedLeagues) {
                Label(silent, systemImage: "exclamationmark.triangle")
            }
            Spacer()
            Text("Schedules and scores: ESPN · TheSportsDB. Coverage varies by league.").foregroundStyle(theme.sportsQuiet)
        }
        .font(.harborTiny)
        .foregroundStyle(theme.inkMuted)
        .padding(.horizontal, Metrics.gutter)
    }
}
