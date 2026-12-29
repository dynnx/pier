import SwiftUI

/// The Sports home: your teams, the day's games by league, and everything live.
struct SportsView: View {
    @State private var board = SportsBoardStore.shared
    @State private var favorites = SportsFavoritesStore.shared
    @State private var picked = SportsPickedDay()
    private var day: Date { picked.day }
    @State private var group: String?
    @State private var otherDay: [SportsGame]?
    @State private var otherFailed = false
    /// Some leagues of another day gave no answer.
    @State private var otherMissing = false
    @State private var home = SportsHomeStore.shared
    @State private var settings = SportsSettings.shared
    /// Stays up after the first pick until "Done", so several teams can be chosen.
    @State private var picking = SportsFavoritesStore.shared.teams.isEmpty && SportsEsportsStore.shared.teams.isEmpty
    @State private var esports = SportsEsportsStore.shared
    @State private var race = SportsTitleRace.shared
    @State private var opensEsports = false

    private static let live = SportsScoresDay.liveKey

    private var isToday: Bool { Calendar.current.isDateInToday(day) }
    private var games: [SportsGame] { favorites.wanted(isToday ? board.today : otherDay ?? []) }
    private var loading: Bool { isToday ? !board.hasLoaded : otherDay == nil && !otherFailed }

    /// All of today is told by the clock; one sport or another day by league.
    private var showsTimeline: Bool { isToday && group == nil }

    private var shown: [SportsGame] {
        switch group {
        case nil: games
        case Self.live: games.filter(\.isLive)
        default: games.filter { $0.group == group }
        }
    }

    var body: some View {
        // With only esports picked, this page is the esports hub.
        if !favorites.needsSetup, favorites.leagues.isEmpty, favorites.watchedCalendars.isEmpty, !board.esportsTitles.isEmpty { SportsEsportsHubView(isHome: true) }
        else if favorites.needsSetup {
            SportsSetupView { withAnimation { picking = true } }.sportsBarTitle("Sports").navigationBarTitleDisplayMode(.inline)
        } else { page }
    }

    private var page: some View {
        ScrollView { if Studio.wins(.sports) { studioPage } else { classicPage } }
        .harborTabFade()
        .harborBackground()
        .sportsBarTitle("Sports")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                NavigationLink(value: SportsRoute.schedule) { Label("Schedule", systemImage: "calendar") }
                NavigationLink(value: SportsRoute.search) { Label("Search teams and players", systemImage: "magnifyingglass") }
                NavigationLink(value: SportsRoute.manage) { Label("Leagues, teams and options", systemImage: "slider.horizontal.3") }
            }
        }
        .refreshable { await board.refresh(force: true); await home.refresh(force: true); if !isToday { await loadDay(force: true) } }
        .task(id: "\(board.hasLoaded)|\(favorites.teams.count)|\(favorites.leagueKeys.count)|\(favorites.showsOnlyMine)") {
            guard board.hasLoaded else { return }
            while !Task.isCancelled {
                await home.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .task(id: "\(board.hasLoaded)|\(LiveTVStore.shared.playlists.count)|\(board.live.map(\.uid).sorted().joined())") {
            guard board.hasLoaded else { return }
            await home.refreshChannels()
        }
        .task(id: favorites.leagueKeys) { await board.autoRefresh() }
        .task { await board.autoRefreshEsports() }
        .task(id: esports.teams.map(\.title)) {
            for title in Set(esports.teams.map(\.title)) { await esports.loadRanking(title); await esports.loadSeason(title) }
            if esports.teams.isEmpty { for title in board.esportsTitles { await esports.loadRanking(title) } }
            await SportsReminders.shared.sync(board.reminded)
        }
        .task(id: "\(Studio.on && followsF1)|\(board.updatedAt?.timeIntervalSince1970 ?? 0)") { if Studio.on, followsF1 { await race.load() } }
        .navigationDestination(isPresented: $opensEsports) { SportsEsportsHubView() }
        .followsToday($picked)
        // Another league means other games on the day in front too.
        .task(id: "\(SportsDates.stamp(day))|\(favorites.leagueKeys)") { await loadDay() }
        // Without these the page would say "No games" for a part of the menu that isn't there any more.
        .onChange(of: SportsScoresDay.still(group, live: games.filter(\.isLive).count, sports: favorites.groups)) { _, still in if !loading, still != group { group = still } }
        .onChange(of: day) { if group == Self.live { group = nil } }
        .task(id: board.sidesAt) { await SportsReminders.shared.sync(board.reminded) }
        .task(id: board.updatedAt) { await SportsReminders.shared.sync(board.reminded); await SportsCloseAlerts.shared.tell(board.today) }
    }

    // MARK: Studio

    private var followsF1: Bool { favorites.leagues.contains { $0.tag == "F1" } }
    /// Esports stand among the games only on the page of everything.
    private var liveMatches: [SportsEsportsMatch] {
        guard onlySport == nil, favorites.shows(.esports) else { return [] }
        return esports.live(nil).filter { !favorites.showsOnlyMine || esports.follows($0) }
    }
    private var isPicking: Bool { picking || (favorites.teams.isEmpty && esports.teams.isEmpty) }

    /// One sport of the menu on this page. A sport that was switched off since shows everything again.
    private var onlySport: String? { group.flatMap { favorites.groups.contains($0) ? $0 : nil } }

    private var data: SportsPageData {
        SportsPageData(today: favorites.wanted(board.today), upcoming: favorites.wanted(board.upcoming), events: favorites.watchedCalendars.flatMap { SportsSkating.events($0) },
                       hasLoaded: board.hasLoaded, hasFailed: board.failure != nil).only(onlySport)
    }

    private var studioPage: some View {
        let data = data, follows = favorites.involvesFollowedTeam
        let lead = SportsPage.lead(today: data.today, upcoming: data.upcoming, events: data.events, follows: follows)
        let top = SportsPage.top(lead: lead, hasLoaded: data.hasLoaded, hasFailed: data.hasFailed)
        let finished = favorites.wanted(board.yesterday).filter { onlySport == nil || $0.group == onlySport }
        let missed = SportsToday.missed(data.today + finished, follows: follows, now: data.now)
        let title = followsF1 && (onlySport == nil || onlySport == "motorsport") ? race.shown(live: data.today.first { $0.league == "F1" && $0.isLive }, now: data.now) : .init()
        // The table would give away a race that is still covered further down.
        let hidesTitle = settings.hidesScores || (!title.isCounting && (title.isFresh || missed.contains { $0.league == "F1" }))
        let aside: SportsToday.Aside? = if case .item(let item) = top {
            SportsToday.aside(item, shows: { if case .game(let game) = item { settings.shows(game) } else { true } }(), race: title.rows, year: title.year, hidesTable: hidesTitle,
                              today: data.today, upcoming: data.upcoming, now: data.now)
        } else { nil }
        return LazyVStack(alignment: .leading, spacing: Spacing.classicSection) {
            VStack(alignment: .leading, spacing: 14) {
                studioHeader
                if top != .loading, top != .offline {
                    SportsPageSummary(data: data, next: SportsPage.nextForYou(today: data.today, upcoming: data.upcoming, follows: follows))
                }
                if data.hasFailed, top != .offline { noScores }
                SportsPageTop(top: top, now: data.now, aside: aside, onRetry: retry).studioFade()
            }
            if favorites.shows(.scores) {
                let on = SportsToday.also(data.today, events: data.events, matches: liveMatches, lead: lead, follows: follows, followsMatch: esports.follows, now: data.now)
                if !on.isEmpty { SportsAlsoOnNow(items: on, isAlso: SportsToday.isOn(lead, now: data.now), now: data.now) }
                VStack(alignment: .leading, spacing: 8) {
                    SportsTodayRows(games: data.today, now: data.now)
                    if !data.hasFailed { SportsSilentNote() }
                }
            }
            studioMine
            if favorites.shows(.scores) {
                let coming = SportsPage.coming(data.upcoming, events: data.events, lead: lead)
                if !coming.isEmpty { SportsComingCards(items: coming) }
                SportsTitleTable(race: title, isHidden: hidesTitle)
                if !missed.isEmpty { SportsMissedRows(games: missed) }
            }
            studioMore
            // Every other sport is behind this, never on the page of somebody who didn't choose it.
            NavigationLink(value: SportsRoute.choose) { Text("All sports") }.buttonStyle(.studio(.secondary, size: .small)).padding(.horizontal, Spacing.page)
            if favorites.shows(.news), !settings.hidesScores, !home.articles.isEmpty {
                VStack(alignment: .leading, spacing: 14) {
                    SportsSectionTitle(title: favorites.teams.isEmpty ? "News" : "News for you")
                    SportsNewsList(articles: Array(home.articles.prefix(12))).padding(.horizontal, Spacing.page)
                }
            }
        }
        .padding(.top, 4).padding(.bottom, 40)
    }

    private func retry() { Task { if isToday { await board.refresh(force: true) } else { await loadDay(force: true) } } }

    private var noScores: some View {
        HStack(spacing: 8) {
            Text("The scores can't be loaded right now").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
            Button("Try again") { retry() }.buttonStyle(.studio(.quiet, size: .small))
        }
        .padding(.horizontal, Spacing.page)
    }

    private var studioHeader: some View {
        StudioPageHeader(title: "Sports", hasWideButtons: true) {
            Button(settings.hidesScores ? "Scores hidden" : "Hide scores") { Haptics.select(); withAnimation(.studioBase) { settings.hidesScores.toggle() } }
                .buttonStyle(.studio(settings.hidesScores ? .primary : .secondary, size: .small)).accessibilityAddTraits(settings.hidesScores ? .isSelected : [])
            Menu {
                Picker("Your sports", selection: $group) {
                    Text("All sports").tag(String?.none)
                    ForEach(favorites.watchedCalendars) { Text($0.title).tag(String?.some($0.groupKey)) }
                    let used = Set(favorites.leagues.map(\.group))
                    ForEach(SportsLeagueCatalog.groups.filter { used.contains($0.key) }) { Text($0.name).tag(String?.some($0.key)) }
                }
                if !board.esportsTitles.isEmpty { Button("Esports") { opensEsports = true } }
            } label: { Text(onlySport.flatMap { key in SportsCalendarSport.allCases.first { $0.groupKey == key }?.title ?? SportsLeagueCatalog.group(key)?.name } ?? "Your sports") }
                .buttonStyle(.studio(.secondary, size: .small))
        }
    }

    @ViewBuilder
    private var studioMine: some View {
        if !favorites.teams.isEmpty || !esports.teams.isEmpty { SportsTeamCards(teams: favorites.teams, cards: home.cards, live: board.live, clubs: esports.teams) }
        if isPicking {
            if !SportsFollowTiles.offered(favorites.leagues).isEmpty { SportsFollowTiles { withAnimation(.studioBase) { picking = false } } }
            if !board.esportsTitles.isEmpty { SportsEsportsTeamsRail(title: nil, isPicking: true) }
        }
        let watchable = home.watchable.filter { !favorites.showsOnlyMine || favorites.involvesFollowedTeam($0.game) }
        if favorites.shows(.watch), !watchable.isEmpty { SportsWatchRail(items: watchable) }
    }

    @ViewBuilder
    private var studioMore: some View {
        if favorites.shows(.events) { SportsBigEventsRow() }
        if SportsSpecials.showsChristmasGames(), favorites.groups.contains("basketball") || favorites.groups.contains("football") { SportsChristmasGamesSection() }
        if SportsSpecials.showsPlayoffs(), favorites.groups.contains("football") { SportsPlayoffsCard() }
        if favorites.shows(.esports) { SportsEsportsHomeSection(showsLive: !favorites.shows(.scores) || onlySport != nil) }
        if let offer = SportsCalendarSport.allCases.first(where: favorites.shouldOffer) { SportsSkatingOffer(sport: offer) }
        if favorites.shows(.highlights) { SportsClipRail(title: favorites.teams.isEmpty ? "Highlights" : "Highlights for you", clips: home.clips) }
        if favorites.shows(.watch), home.hasChannels == false, !ParentalStore.shared.hidesLiveTV { SportsChannelsPrompt() }
    }

    // MARK: Classic

    private var classicPage: some View {
            LazyVStack(alignment: .leading, spacing: 18) {
                personal
                if favorites.shows(.scores) {
                HeadingRow {
                    Text("Scores").font(.sportsHeading(21, weight: .medium)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                } trailing: {
                    Button(settings.hidesScores ? "Show scores" : "Hide scores") { Haptics.select(); withAnimation(.harbor()) { settings.hidesScores.toggle() } }
                        .buttonStyle(.studio(.quiet, size: .small))
                }
                .padding(.horizontal, Spacing.page).padding(.top, 8)
                SportsDayStrip(day: $picked.day)
                chips
                if isToday { SportsSilentNote() }
                if isToday, board.failure != nil, !shown.isEmpty { noScores }
                content
                if !loading, isToday || shown.isEmpty { SportsNextDays(days: nextDays) }
                afterScores
                }
                NavigationLink(value: SportsRoute.choose) { Text("All sports") }.buttonStyle(.studio(.secondary, size: .small)).padding(.horizontal, Spacing.page).padding(.top, 8)
                if favorites.shows(.news), !settings.hidesScores, !home.articles.isEmpty {
                    SportsBlock(title: favorites.teams.isEmpty ? "News" : "News for you") { SportsNewsList(articles: Array(home.articles.prefix(12))) }.padding(.top, 8)
                }
            }
            .padding(.top, 6).padding(.bottom, 40)
    }

    /// What follows the day in front.
    private var nextDays: [(day: Date, games: [SportsGame])] {
        SportsScoresDay.next(favorites.wanted(board.today + board.upcoming), after: day, group: group)
    }

    /// The title race and the results that were missed.
    @ViewBuilder private var afterScores: some View {
        if isToday, group != Self.live {
            let data = data, finished = favorites.wanted(board.yesterday).filter { onlySport == nil || $0.group == onlySport }
            let missed = SportsToday.missed(data.today + finished, follows: favorites.involvesFollowedTeam, now: data.now)
            if followsF1, onlySport == nil || onlySport == "motorsport" {
                let title = race.shown(live: data.today.first { $0.league == "F1" && $0.isLive }, now: data.now)
                SportsTitleTable(race: title, isHidden: settings.hidesScores || (!title.isCounting && (title.isFresh || missed.contains { $0.league == "F1" })))
            }
            if !missed.isEmpty { SportsMissedRows(games: missed) }
        }
    }

    private func loadDay(force: Bool = false) async {
        guard !isToday else { return }
        otherDay = nil; otherFailed = false; otherMissing = false
        let leagues = favorites.leagues
        let slice = await SportsESPNClient.shared.games(leagues, on: day, force: force)
        guard !Task.isCancelled else { return }
        if !leagues.isEmpty, slice.failedLeagues.count == leagues.count { otherFailed = true; return }
        otherDay = slice.games; otherMissing = !slice.failedLeagues.isEmpty
    }

    // MARK: Parts

    /// Your teams and what you can watch, before the day's scores.
    @ViewBuilder
    private var personal: some View {
        Text(SportsBriefing.line(today: favorites.wanted(board.today), upcoming: board.upcoming, teams: favorites.teams, spoils: !settings.hidesScores))
            .font(.sports(15)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true).padding(.horizontal, Spacing.page)
        if let lead = SportsTaste.current.lead(today: board.today, upcoming: board.upcoming, yesterday: board.yesterday, onlyMine: favorites.showsOnlyMine) {
            NavigationLink(value: SportsRoute.game(lead.game)) { SportsHeroCard(game: lead.game, reason: lead.reason) }.buttonStyle(.pressScale)
        }
        if picking || (favorites.teams.isEmpty && esports.teams.isEmpty) { SportsTeamStarter { withAnimation { picking = false } } } else { SportsTeamsRail() }
        if picking || (favorites.teams.isEmpty && esports.teams.isEmpty), !board.esportsTitles.isEmpty { SportsEsportsTeamsRail(title: nil, isPicking: true) }
        let watchable = home.watchable.filter { !favorites.showsOnlyMine || favorites.involvesFollowedTeam($0.game) }
        if favorites.shows(.watch), !watchable.isEmpty { SportsWatchRail(items: watchable) }
        if favorites.shows(.events) { SportsBigEventsRow() }
        if SportsSpecials.showsChristmasGames(), favorites.groups.contains("basketball") || favorites.groups.contains("football") { SportsChristmasGamesSection() }
        if SportsSpecials.showsPlayoffs(), favorites.groups.contains("football") { SportsPlayoffsCard() }
        if favorites.shows(.esports) { SportsEsportsHomeSection() }
        ForEach(favorites.watchedCalendars) { SportsSkatingCard(sport: $0) }
        if let offer = SportsCalendarSport.allCases.first(where: favorites.shouldOffer) { SportsSkatingOffer(sport: offer) }
        if favorites.shows(.highlights) { SportsClipRail(title: favorites.teams.isEmpty ? "Highlights" : "Highlights for you", clips: home.clips) }
        if favorites.shows(.watch), home.hasChannels == false, !ParentalStore.shared.hidesLiveTV { SportsChannelsPrompt() }
    }

    private var chips: some View {
        let used = Set(favorites.leagues.map(\.group))
        let count = games.filter(\.isLive).count
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Chip(title: "All", isSelected: group == nil) { group = nil }
                if count > 0 { Chip(title: "Live \(count)", systemImage: Studio.wins(.sports) ? nil : "dot.radiowaves.left.and.right", isSelected: group == Self.live) { group = Self.live } }
                if !board.esportsTitles.isEmpty {
                    Chip(title: "Esports", systemImage: Studio.wins(.sports) ? nil : "gamecontroller.fill", isSelected: false) { opensEsports = true }
                }
                ForEach(favorites.watchedCalendars) { sport in
                    NavigationLink(value: sport.route) {
                        HStack(spacing: 6) {
                            if !Studio.wins(.sports) { Image(systemName: sport.symbol).font(.system(size: 13, weight: .semibold)) }
                            Text(sport.title).font(.sports(Studio.wins(.sports) ? 14 : 14.5, weight: Studio.wins(.sports) ? .medium : .semibold))
                        }
                        .foregroundStyle(Color.ink).padding(.horizontal, Studio.wins(.sports) ? 14 : 15).frame(height: Studio.wins(.sports) ? 34 : 36)
                        .background(Color.elevated, in: Capsule()).overlay(Capsule().strokeBorder(Studio.wins(.sports) ? Color.clear : Color.edgeSoft, lineWidth: 1))
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.pressScale)
                }
                ForEach(SportsLeagueCatalog.groups.filter { used.contains($0.key) }) { g in
                    Chip(title: g.name, systemImage: Studio.wins(.sports) ? nil : g.symbol, isSelected: group == g.key) { group = g.key }
                }
            }
            .padding(.horizontal, Spacing.page)
        }
    }

    @ViewBuilder
    private var content: some View {
        if loading {
            ForEach(0..<4, id: \.self) { _ in Skeleton(radius: Studio.wins(.sports) ? 12 : Radius.Classic.art).frame(height: 92).padding(.horizontal, Spacing.page) }
        } else if shown.isEmpty {
            let failed = isToday ? board.failure != nil : otherFailed, isPartly = isToday ? !board.failedLeagues.isEmpty : otherMissing
            VStack(alignment: .leading, spacing: 10) {
                Text(failed ? "The scores can't be loaded right now." : isPartly ? "Some of your leagues gave no answer." : nothingOn)
                    .font(.sports(15)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
                if failed || isPartly { Button("Try again") { retry() }.buttonStyle(.studio(.secondary, size: .small)) }
                else if favorites.leagues.isEmpty { NavigationLink(value: SportsRoute.choose) { Text("Choose leagues") }.buttonStyle(.studio(.secondary, size: .small)) }
            }
            .padding(.horizontal, Spacing.page)
        } else if showsTimeline {
            // The classic page has no row of live games.
            let live = SportsTaste.current.sorted(shown.filter(\.isLive))
            if !live.isEmpty { SportsGameList(games: live, showsLeague: true) }
            SportsTimelineView(games: shown)
        } else {
            ForEach(sections, id: \.league.key) { section in
                NavigationLink(value: SportsRoute.league(section.league.key)) {
                    HStack(spacing: 8) {
                        SportsLogo(url: section.league.logoURL, name: section.league.name, size: 22)
                        Text(section.league.name).font(.display(18)).foregroundStyle(Color.ink)
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.inkSubtle)
                        Spacer()
                    }
                    .padding(.horizontal, Spacing.page).frame(minHeight: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.top, 4).padding(.bottom, -8)
                let limit = group == nil && section.games.count > 6 ? 5 : section.games.count
                SportsGameList(games: Array(SportsTaste.current.sorted(section.games).prefix(limit)))
                if section.games.count > limit {
                    Button("\(section.games.count - limit) more in \(section.league.name)") { group = section.league.group }
                        .font(.sports(13, weight: .semibold)).foregroundStyle(Color.accent).padding(.horizontal, Spacing.page).padding(.top, -6)
                }
            }
        }
    }

    private var nothingOn: String {
        if favorites.leagues.isEmpty { return "The scores of the leagues you follow stand here." }
        let day = isToday ? "today" : "on \(day.formatted(.dateTime.weekday(.wide).month().day()))"
        return favorites.showsOnlyMine ? "None of your teams play \(day)." : "Nothing in your leagues \(day)."
    }

    private var sections: [(league: SportsLeague, games: [SportsGame])] {
        let byLeague = Dictionary(grouping: shown, by: \.league)
        return favorites.leagues.compactMap { league in byLeague[league.tag].map { (league, $0) } }
            .enumerated().sorted { a, b in
                let x = a.element.1.contains(where: \.isLive), y = b.element.1.contains(where: \.isLive)
                return x == y ? a.offset < b.offset : x
            }.map(\.element)
    }
}

/// A league's mark and name over its games.
struct SportsLeagueHeading: View {
    let league: SportsLeague
    var count: Int? = nil

    var body: some View {
        HStack(spacing: 9) {
            SportsLogo(url: league.logoURL, name: league.name, size: 20)
            WholeWords(league.name, studio: 16, .semibold).foregroundStyle(Color.ink).sportsLines(1)
            if let count { Text("\(count)").font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkSubtle) }
            Spacer(minLength: 8)
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .medium)).foregroundStyle(Color.inkSubtle)
        }
        .padding(.horizontal, Spacing.page).frame(minHeight: 44).contentShape(Rectangle())
    }
}

struct SportsTeamBubble: View {
    let team: SportsTeam
    var live = false

    var body: some View {
        VStack(spacing: 6) {
            SportsLogo(url: team.logoURL, name: team.name, size: 38)
                .frame(width: 60, height: 60)
                .background(Color.surface, in: Circle())
                .overlay(Circle().strokeBorder(live ? Color.danger : Studio.wins(.sports) ? .clear : Color.edgeSoft, lineWidth: live ? 2 : 1))
                .overlay(alignment: .bottom) {
                    if live, Studio.wins(.sports) { SportsLivePill().offset(y: 6) } else if live {
                        Text("LIVE").font(.system(size: 8.5, weight: .sportsHeavy)).foregroundStyle(.white)
                            .padding(.horizontal, 5).padding(.vertical, 2).background(Color.danger, in: Capsule()).offset(y: 5)
                    }
                }
            Text(team.name).font(.sports(11.5, weight: .medium)).foregroundStyle(Color.ink).sportsLines(1).multilineTextAlignment(.center).frame(width: 70 * SportsType.growth)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(team.name + (live ? ", playing now" : ""))
    }
}

private struct SportsFollowsToday: ViewModifier {
    @Binding var picked: SportsPickedDay
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .onAppear(perform: move)
            .onChange(of: phase) { _, phase in if phase == .active { move() } }
            // Comes at midnight, or when Pier wakes after it.
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in move() }
    }

    private func move() {
        // The board still holds yesterday until it is asked again.
        if picked.move() { Task { await SportsBoardStore.shared.refresh() } }
    }
}

extension View {
    /// A page left open over midnight, or found again next morning, shows the new day.
    func followsToday(_ picked: Binding<SportsPickedDay>) -> some View { modifier(SportsFollowsToday(picked: picked)) }
}

/// Two weeks either side of today.
struct SportsDayStrip: View {
    @Binding var day: Date
    private let days: [Date] = {
        let today = Calendar.current.startOfDay(for: Date())
        return (-14...14).compactMap { Calendar.current.date(byAdding: .day, value: $0, to: today) }
    }()

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(days, id: \.self) { date in
                        let on = Calendar.current.isDate(date, inSameDayAs: day)
                        let today = Calendar.current.isDateInToday(date)
                        Button { Haptics.select(); day = date } label: {
                            VStack(spacing: 3) {
                                Text(today ? "Today" : date.formatted(.dateTime.weekday(.abbreviated))).font(.sports(11.5, weight: .medium))
                                Text(date.formatted(.dateTime.day())).font(.sports(17, weight: .sportsBold)).monospacedDigit()
                            }
                            .foregroundStyle(Studio.wins(.sports) ? (on || today ? Color.ink : Color.inkSubtle) : on ? Color.onAccent : today ? Color.accent : Color.inkMuted)
                            .frame(width: 50 * SportsType.growth, height: 52 * SportsType.growth)
                            .background(on ? AnyShapeStyle(Studio.wins(.sports) ? Color.elevated : Color.accent) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(date.formatted(date: .complete, time: .omitted))
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .id(date)
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
            .onAppear { proxy.scrollTo(day, anchor: .center) }
        }
    }
}

/// The day's biggest game, in the teams' own colours.
struct SportsHeroCard: View {
    let game: SportsGame
    /// Why this game leads: "Your team is on".
    var reason: String? = nil
    @Environment(\.dynamicTypeSize) private var typeSize
    private var isLarge: Bool { typeSize.isAccessibilitySize }

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    // MARK: Studio

    private var studio: some View {
        VStack(spacing: 16) {
            let about = Text([game.leagueDef?.name, game.isLive && reason == "Live now" ? nil : reason].compactMap { $0 }.joined(separator: ", "))
                .font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
            if isLarge {
                VStack(alignment: .leading, spacing: 4) {
                    about.multilineTextAlignment(.leading)
                    SportsStatusText(game: game)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: 8) {
                    about.lineLimit(1)
                    Spacer(minLength: 8)
                    SportsStatusText(game: game).layoutPriority(1)
                }
            }
            if game.isFieldEvent || game.away.name.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text(game.title).font(.studio(20, .semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.leading)
                    if let first = game.field.first, SportsSettings.shared.shows(game) { Text("1. \(first.name)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                studioTeams
            }
            if let line = game.moment.flatMap({ SportsSettings.shared.shows(game) ? $0 : nil }) ?? SportsFormat.broadcasts(game) {
                Text(line).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(isLarge ? 2 : 1).multilineTextAlignment(.center)
            }
        }
        .padding(16)
        .studioGroup()
        .padding(.horizontal, Spacing.page)
        .accessibilityElement(children: .combine)
    }

    /// The largest text has no room for the score between the teams, nor have two long names on a small phone.
    @ViewBuilder
    private var studioTeams: some View {
        let under = VStack(spacing: 16) { HStack(alignment: .top, spacing: 8) { studioSide(game.home); studioSide(game.away) }; studioScore }
        if isLarge { under } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { studioSide(game.home); studioScore; studioSide(game.away) }
                under
            }
        }
    }

    private var studioScore: some View {
        Text(score).font(.studio(game.state == .pre ? 16 : 32, game.state == .pre ? .regular : .semibold)).monospacedDigit()
            .foregroundStyle(game.state == .pre ? Color.inkSubtle : Color.ink).contentTransition(.numericText())
            .lineLimit(1).minimumScaleFactor(0.5).frame(minWidth: 96)
    }

    private func studioSide(_ side: SportsSide) -> some View {
        VStack(spacing: 10) {
            SportsLogo(url: side.logoURL, name: side.name, size: 54, portrait: side.isAthlete)
            WholeWords(side.name, studio: Studio.labelSize, .medium, isNarrow: true, pair: [game.home.name, game.away.name]).foregroundStyle(Color.ink).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: Classic

    private var classic: some View {
        let tint = SportsTint(game)
        return classicCard(tint)
    }

    private func classicCard(_ tint: SportsTint) -> some View {
        VStack(spacing: 12) {
            SportsBeside(spacing: 6, gap: 8) {
                Text([game.leagueDef?.name, game.isLive && reason == "Live now" ? nil : reason].compactMap { $0 }.joined(separator: " · ")).font(.sports(12.5, weight: .semibold)).foregroundStyle(.white.opacity(0.85)).sportsLines(1)
            } numbers: {
                Text(game.isLive ? "LIVE · \(SportsFormat.status(game))" : SportsFormat.status(game))
                    .font(.sports(12, weight: .sportsBold)).monospacedDigit().foregroundStyle(.white)
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(game.isLive ? Color.danger : .black.opacity(0.35), in: Capsule())
            }
            if game.isFieldEvent || game.away.name.isEmpty {
                Text(game.title).font(.display(24)).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                let under = VStack(spacing: 12) { HStack(alignment: .top, spacing: 8) { side(game.home); side(game.away) }; classicScore }
                if isLarge { under } else {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { side(game.home); classicScore; side(game.away) }
                        under
                    }
                }
            }
            if let line = game.moment.flatMap({ SportsSettings.shared.shows(game) ? $0 : nil }) ?? SportsFormat.broadcasts(game) {
                Text(line).font(.sports(12.5)).foregroundStyle(.white.opacity(0.8)).sportsLines(1).multilineTextAlignment(.center)
            }
        }
        .padding(16)
        .background {
            ZStack {
                Color(white: 0.09)
                LinearGradient(colors: [tint.home.color.opacity(0.55), .clear, tint.away.color.opacity(0.55)], startPoint: .leading, endPoint: .trailing)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radius.Classic.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.Classic.xl, style: .continuous).strokeBorder(.white.opacity(0.08)))
        .padding(.horizontal, Spacing.page)
        .accessibilityElement(children: .combine)
    }

    private var classicScore: some View {
        Text(score).font(.sports(game.state == .pre ? 20 : 34, weight: .sportsHeavy)).monospacedDigit().foregroundStyle(.white)
            .lineLimit(1).minimumScaleFactor(0.5).frame(minWidth: 96)
    }

    private var score: String {
        if game.state == .pre { return "vs" }
        return SportsSettings.shared.shows(game) ? "\(game.home.score) – \(game.away.score)" : "• – •"
    }

    private func side(_ side: SportsSide) -> some View {
        VStack(spacing: 8) {
            SportsLogo(url: side.logoURL, name: side.name, size: 58, portrait: side.isAthlete)
            WholeWords(side.name, points: SportsType.name(14), isNarrow: true, pair: [game.home.name, game.away.name]) { .system(size: $0, weight: .semibold) }.fixedSize(horizontal: false, vertical: true).foregroundStyle(.white).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

/// "Your teams" on Harbor's Home: the next or current game of each followed team.
struct SportsHomeRail: View {
    @Environment(\.homeRowName) private var rowName
    @State private var board = SportsBoardStore.shared
    @State private var favorites = SportsFavoritesStore.shared

    private var games: [SportsGame] {
        var seen = Set<String>()
        let order = board.today.filter { !SportsSilence.isBehind($0) } + board.today.filter { SportsSilence.isBehind($0) } + board.upcoming + board.yesterday
        return order.filter { game in
            guard let team = favorites.followedTeam(in: game) else { return false }
            return seen.insert(team.uid).inserted
        }
        .sorted { (SportsSilence.rank($0), $0.startMs) < (SportsSilence.rank($1), $1.startMs) }
    }

    var body: some View {
        if !favorites.teams.isEmpty {
            VStack(alignment: .leading, spacing: Studio.wins(.sports) ? Studio.headerGap : 10) {
                SectionHeader(title: rowName ?? HomeRailsStore.shared.title(.teams), destination: SportsRoute.hub)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Studio.wins(.sports) ? Studio.cardGap : Spacing.rail) {
                        ForEach(games, id: \.uid) { game in
                            NavigationLink(value: SportsRoute.game(game)) {
                                if Studio.wins(.sports) { SportsMatchCard(game: game, width: 270) } else { SportsGameRow(game: game, showsLeague: true).frame(width: 300).sportsCard() }
                            }
                            .buttonStyle(.pressScale)
                        }
                        if games.isEmpty {
                            Text(board.hasLoaded ? "No games in the next two weeks." : "Loading scores…")
                                .font(.sports(14)).foregroundStyle(Color.inkMuted).frame(minHeight: 60)
                        }
                    }
                    .padding(.horizontal, Spacing.page)
                }
                .scrollClipDisabled()
            }
            .task(id: favorites.leagueKeys) { await board.autoRefresh() }
        }
    }
}

/// Which leagues have not answered, so that a missing game has a reason. Nothing answered at all and nothing to show: the page says that itself.
struct SportsSilentNote: View {
    private let board = SportsBoardStore.shared

    private var text: String? {
        if board.failure != nil { return board.today.isEmpty ? nil : "Scores could not be refreshed" }
        return SportsSilence.text(board.failedLeagues)
    }

    var body: some View {
        if let text {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "exclamationmark.triangle").accessibilityHidden(true)
                Text(text).fixedSize(horizontal: false, vertical: true)
            }
            .font(.sports(13)).foregroundStyle(Color.inkMuted).padding(.horizontal, Spacing.page)
        }
    }
}
