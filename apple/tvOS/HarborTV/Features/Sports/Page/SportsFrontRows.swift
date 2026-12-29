import SwiftUI

private let columnGap: CGFloat = 26
private func grid(_ count: Int) -> [GridItem] { Array(repeating: GridItem(.flexible(), spacing: columnGap, alignment: .top), count: count) }

/// A title with a quiet link on the right.
struct SportsSectionHead: View {
    let title: String
    var note: String? = nil
    var action: String? = nil
    var run: () -> Void = {}
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(alignment: .center, spacing: 20) {
            Text(title).font(.studio(34, .semibold)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
            if let note { Text(note).font(.studio(24)).foregroundStyle(theme.inkMuted).lineLimit(1) }
            Spacer(minLength: 20)
            if let action { SportsLinkButton(title: action, run: run) }
        }
        .frame(minHeight: 54)
    }
}

/// Plain words that light up under the remote.
struct SportsLinkButton: View {
    let title: String
    var symbol: String? = nil
    let run: () -> Void

    var body: some View {
        Button(action: run) {
            HStack(spacing: 10) { Text(title); if let symbol { Image(systemName: symbol).font(.system(size: 18, weight: .semibold)) } }
        }
        .buttonStyle(Style())
    }

    private struct Style: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View { Face(configuration: configuration) }
    }
    private struct Face: View {
        let configuration: ButtonStyle.Configuration
        @Environment(\.isFocused) private var focused
        @Environment(\.theme) private var theme
        var body: some View {
            configuration.label.font(.studio(24, .medium)).foregroundStyle(focused ? theme.canvas : theme.inkMuted)
                .padding(.horizontal, 20).frame(height: 48)
                .background(focused ? theme.ink : .clear, in: Capsule())
                .opacity(configuration.isPressed ? 0.8 : 1)
                .animation(.studio(0.15), value: focused)
        }
    }
}

/// For you, Live now, Schedule, Explore sports, Your events: the one shown is underlined.
struct SportsTabs<Tab: Hashable>: View {
    let tabs: [(tab: Tab, name: String)]
    let selected: Tab
    /// Whether the first tab has the remote.
    var isOnFirst: FocusState<Bool>.Binding
    let pick: (Tab) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 14) {
            ForEach(tabs, id: \.tab) { item in
                Button { pick(item.tab) } label: { Text(item.name) }
                    .buttonStyle(Style(isOn: item.tab == selected))
                    .modifier(First(isOn: item.tab == tabs.first?.tab ? isOnFirst : nil))
                    .accessibilityAddTraits(item.tab == selected ? .isSelected : [])
            }
            Spacer(minLength: 0)
        }
        .overlay(alignment: .bottom) { Rectangle().fill(theme.edgeSoft).frame(height: 1).offset(y: 5) }
        .focusSection()
    }

    private struct First: ViewModifier {
        let isOn: FocusState<Bool>.Binding?
        func body(content: Content) -> some View { if let isOn { content.focused(isOn) } else { content } }
    }
    private struct Style: ButtonStyle {
        let isOn: Bool
        func makeBody(configuration: Configuration) -> some View { Face(configuration: configuration, isOn: isOn) }
    }
    private struct Face: View {
        let configuration: ButtonStyle.Configuration
        let isOn: Bool
        @Environment(\.isFocused) private var focused
        @Environment(\.theme) private var theme
        var body: some View {
            configuration.label.font(.studio(26, isOn ? .semibold : .medium)).foregroundStyle(focused ? theme.canvas : isOn ? theme.ink : theme.inkMuted)
                .padding(.horizontal, 20).frame(height: 52)
                .background(focused ? theme.ink : .clear, in: Capsule())
                .overlay(alignment: .bottom) { if isOn { Rectangle().fill(theme.ink).frame(height: 3).padding(.horizontal, 20).offset(y: 6) } }
                .animation(.studio(0.15), value: focused)
        }
    }
}

// MARK: - Live now

struct SportsLiveGrid: View {
    let games: [SportsGame]
    let open: (SportsGame) -> Void

    var body: some View {
        LazyVGrid(columns: grid(4), spacing: 36) { ForEach(games, id: \.uid) { SportsLiveTile(game: $0, open: open) } }.focusSection()
    }
}

struct SportsLiveTile: View {
    let game: SportsGame
    let open: (SportsGame) -> Void
    @Environment(\.theme) private var theme

    private var pair: (home: SportsTeamPaint, away: SportsTeamPaint)? { game.isNamedEvent || game.away.name.isEmpty ? nil : SportsTeamPaint.pair(home: game.home, away: game.away) }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Button { open(game) } label: {
                Color.clear.aspectRatio(16 / 9, contentMode: .fit).overlay {
                    if let pair {
                        HStack(spacing: 0) { half(game.away, pair.away, leading: true); half(game.home, pair.home, leading: false) }
                    } else {
                        ZStack(alignment: .bottomLeading) {
                            SportsScene(item: .game(game), width: 640)
                            LinearGradient(colors: [.black.opacity(0.84), .black.opacity(0.05)], startPoint: .bottom, endPoint: UnitPoint(x: 0.5, y: 0.28))
                            words.padding(20)
                        }
                        .foregroundStyle(.white)
                    }
                }
            }
            .buttonStyle(CardButtonStyle(focusScale: 1.05))
            .accessibilityLabel(spoken)
            .modifier(SportsGameMenu(game: game))
            HStack(spacing: 12) {
                SportsLiveText(game: game)
                Spacer(minLength: 6)
                Text(game.whereText).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1)
            }
        }
    }

    private func half(_ side: SportsSide, _ paint: SportsTeamPaint, leading: Bool) -> some View {
        let text = game.scoreText(side)
        return VStack(alignment: leading ? .leading : .trailing, spacing: 0) {
            HStack(spacing: 10) {
                if leading { SportsMark(side: side, size: 40) }
                Text(SportsNick.short(side, league: game.league)).font(.studio(28, .bold)).lineLimit(1).minimumScaleFactor(0.65)
                if !leading { SportsMark(side: side, size: 40) }
            }
            Spacer(minLength: 0)
            Text(text).font(.studio(SportsPage.scoreSize(text, 100, 58, 36), .bold)).tracking(text.count > 5 ? -1 : -4).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).padding(.bottom, -12)
        }
        .foregroundStyle(paint.ink)
        .padding(.horizontal, 20).padding(.vertical, 18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: leading ? .leading : .trailing)
        .background(paint.color)
    }

    @ViewBuilder
    private var words: some View {
        let first = SportsPage.leaders(game, shows: SportsSettings.shared.shows(game))
        VStack(alignment: .leading, spacing: 4) {
            if game.isFieldEvent, !SportsSettings.shared.shows(game) {
                Text("Order hidden").font(.studio(26, .semibold))
            } else if game.isFieldEvent, let leader = first.first {
                Text("\(leader) leads").font(.studio(26, .semibold)).lineLimit(2)
                if first.count > 2 { Text("\(first[1]) second, \(first[2]) third").font(.studio(22, .medium)).lineLimit(1) }
            } else if game.isNamedEvent || game.away.name.isEmpty {
                Text(SportsNick.title(game)).font(.studio(26, .semibold)).lineLimit(2)
                if !game.away.name.isEmpty { Text("\(game.home.name) · \(game.away.name)").font(.studio(22, .medium)).lineLimit(1) }
            } else {
                ForEach([game.away, game.home], id: \.name) { side in
                    HStack(spacing: 14) { Text(side.name).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 8); Text(game.scoreText(side)).fontWeight(.bold).monospacedDigit() }.font(.studio(25))
                }
            }
        }
    }

    private var spoken: String {
        let score = game.hasScore && SportsSettings.shared.shows(game) && !game.away.name.isEmpty && !game.isNamedEvent ? "\(game.away.name) \(game.away.score), \(game.home.name) \(game.home.score)" : SportsNick.title(game)
        return "\(score). Live, \(game.detail)"
    }
}

/// Holding a game: its reminder, its score while scores are hidden, and fewer games of a sport.
struct SportsGameMenu: ViewModifier {
    let game: SportsGame

    func body(content: Content) -> some View {
        content.contextMenu {
            if game.state == .pre, game.start != nil { Button(SportsAlerts.shared.isSet(game.uid) ? "Remove the reminder" : "Remind me") { SportsAlerts.shared.toggle(game) } }
            if !SportsSettings.shared.shows(game) { Button("Show score") { SportsSettings.shared.revealed.insert(game.uid) } }
            if game.leagueDef != nil { StandingsButton(game: game) }
        }
    }

    private struct StandingsButton: View {
        let game: SportsGame
        @Environment(\.navigate) private var navigate
        var body: some View { Button("Standings") { navigate(SportsRoutes.standings(leagueTag: game.league, highlight: [game.home.id, game.away.id])) } }
    }
}

// MARK: - Also on now

/// Everything else that is on, one line each, with the number that matters in that sport.
struct SportsAlsoOnNow: View {
    let items: [SportsOnNow]
    let now: Date
    let open: (SportsOnNow) -> Void
    @State private var showsAll = false
    private static let limit = 6

    var body: some View {
        let isLong = items.count > Self.limit + 1
        VStack(alignment: .leading, spacing: 14) {
            VStack(spacing: 6) {
                ForEach(showsAll || !isLong ? items : Array(items.prefix(Self.limit))) { item in
                    Button { open(item) } label: { SportsNowWords(item: item, now: now) }.buttonStyle(SportsRowStyle()).modifier(Hold(item: item))
                }
            }
            .focusSection()
            if isLong { SportsLinkButton(title: showsAll ? "Show fewer" : "Show all \(items.count)") { showsAll.toggle() } }
        }
    }

    private struct Hold: ViewModifier {
        let item: SportsOnNow
        func body(content: Content) -> some View { if case .item(.game(let game)) = item { content.modifier(SportsGameMenu(game: game)) } else { content } }
    }
}

private struct SportsNowWords: View {
    let item: SportsOnNow
    let now: Date
    @Environment(\.theme) private var theme
    private static let live = Color(red: 1, green: 0.42, blue: 0.36)

    var body: some View {
        HStack(spacing: 22) {
            mark.frame(width: 84, height: 54).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(.white.opacity(0.18), lineWidth: 1) }.accessibilityHidden(true)
            words.frame(maxWidth: .infinity, alignment: .leading)
            Text(place).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1)
            status.frame(width: 250, alignment: .trailing)
        }
        .padding(.horizontal, 14).frame(height: 84).accessibilityElement(children: .combine)
    }

    @ViewBuilder private var mark: some View {
        switch item {
        case .match: SportsPhotoView(name: SportsPhoto.of(group: "esports"), width: 200)
        case .item(.event(let event)): SportsScene(item: .event(event), width: 200)
        case .item(.game(let game)):
            if !game.isNamedEvent, !game.away.name.isEmpty, let pair = SportsTeamPaint.pair(home: game.home, away: game.away) { HStack(spacing: 0) { pair.away.color; pair.home.color } }
            else { SportsScene(item: .game(game), width: 200) }
        }
    }

    @ViewBuilder private var words: some View {
        switch item {
        case .item(.game(let game)):
            if game.isNamedEvent || game.away.name.isEmpty {
                two(SportsNick.title(game), under(game))
            } else {
                HStack(spacing: 14) { side(SportsNick.of(game.away, league: game.league), game.scoreText(game.away)); side(SportsNick.of(game.home, league: game.league), game.scoreText(game.home)) }
            }
        case .item(.event(let event)): two(event.fullName, event.detail)
        case .match(let match):
            HStack(spacing: 14) { ForEach(Array(match.teams.enumerated()), id: \.offset) { _, team in side(team.name, SportsSettings.shared.hidesScores ? "•" : team.score.map(String.init) ?? "–") } }
        }
    }

    private func under(_ game: SportsGame) -> String? {
        let shows = SportsSettings.shared.shows(game)
        if let first = SportsPage.leaders(game, shows: shows).first { return "\(first) leads" }
        if game.isFieldEvent { return shows ? nil : "Order hidden" }
        return game.away.name.isEmpty ? nil : "\(game.home.name) and \(game.away.name)"
    }
    private func two(_ title: String, _ note: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.studio(27, .semibold)).foregroundStyle(theme.ink).lineLimit(1)
            if let note, !note.isEmpty { Text(note).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1) }
        }
    }
    private func side(_ name: String, _ score: String) -> some View {
        HStack(spacing: 14) {
            Text(name).font(.studio(27, .semibold)).lineLimit(1).minimumScaleFactor(0.7)
            Text(score).font(.studio(30, .bold)).monospacedDigit().lineLimit(1).layoutPriority(1)
            Spacer(minLength: 0)
        }
        .foregroundStyle(theme.ink).frame(maxWidth: .infinity, alignment: .leading)
    }

    private var place: String {
        switch item {
        case .item(.game(let game)): game.whereText
        case .item(.event(let event)): event.place
        case .match(let match): match.bestOf.map { "\(match.title.name) · Best of \($0)" } ?? match.title.name
        }
    }
    @ViewBuilder private var status: some View {
        switch item {
        case .item(.game(let game)): SportsLiveText(game: game, size: 23)
        case .item(.event(let event)):
            let day = SportsToday.day(of: event, now: now)
            VStack(alignment: .trailing, spacing: 8) {
                Text(day.days > 1 ? "Day \(day.day) of \(day.days)" : "Today").font(.studio(23, .semibold)).monospacedDigit().foregroundStyle(Self.live)
                if day.days > 1, day.days <= 10 {
                    HStack(spacing: 5) { ForEach(1 ... day.days, id: \.self) { Capsule().fill($0 == day.day ? Self.live : theme.ink.opacity($0 < day.day ? 0.55 : 0.18)).frame(width: 14, height: 5) } }.accessibilityHidden(true)
                }
            }
        case .match: Text("Live").font(.studio(23, .semibold)).foregroundStyle(Self.live)
        }
    }
}

// MARK: - The title race

/// The drivers' championship as a race: how far everyone is behind the leader.
struct SportsTitleTable: View {
    let race: SportsTitleRace.Shown
    @Environment(\.theme) private var theme

    var body: some View {
        let lead = max(race.rows.first?.points ?? 1, 1)
        VStack(spacing: 0) {
            ForEach(race.rows.prefix(8)) { row in
                HStack(spacing: 20) {
                    Text("\(row.place)").foregroundStyle(theme.inkMuted).monospacedDigit().frame(width: 40, alignment: .leading)
                    Text(row.name).fontWeight(.semibold).foregroundStyle(theme.ink).lineLimit(1).minimumScaleFactor(0.8).frame(width: 330, alignment: .leading)
                    Text(row.team).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1).frame(width: 240, alignment: .leading)
                    GeometryReader { area in
                        HStack(spacing: 0) {
                            Rectangle().fill(theme.ink.opacity(0.55)).frame(width: area.size.width * (row.points - row.gain) / lead)
                            if row.gain > 0 { Rectangle().fill(theme.ink).frame(width: area.size.width * row.gain / lead) }
                        }
                        .clipShape(Capsule())
                    }
                    .frame(height: 6).accessibilityHidden(true)
                    Text(row.move == 0 ? "" : "\(row.move > 0 ? "▲" : "▼")\(abs(row.move))").font(.studio(21, .semibold)).foregroundStyle(theme.inkMuted).frame(width: 60, alignment: .trailing)
                    Text(row.place == 1 ? "Leader" : "−\(SportsToday.points(lead - row.points))").font(.studio(22)).foregroundStyle(theme.inkMuted).monospacedDigit().frame(width: 90, alignment: .trailing)
                    Text(SportsToday.points(row.points)).fontWeight(.semibold).foregroundStyle(theme.ink).monospacedDigit().frame(width: 90, alignment: .trailing)
                }
                .font(.studio(25)).frame(height: 52).accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 14)
    }
}

// MARK: - While you were away

/// Finished events, by name only. The first press shows the result, the next one opens the event.
struct SportsMissedList: View {
    let games: [SportsGame]
    let open: (SportsGame) -> Void
    @State private var shown: Set<String> = []
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 6) {
            ForEach(games, id: \.uid) { game in
                let result = SportsToday.result(game), isShown = shown.contains(game.uid)
                Button {
                    if result != nil, !isShown { SportsSettings.shared.revealed.insert(game.uid); shown.insert(game.uid) } else { open(game) }
                } label: {
                    HStack(spacing: 22) {
                        Text(day(game)).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1).minimumScaleFactor(0.8).frame(width: 150, alignment: .leading)
                        Text(SportsNick.title(game)).font(.studio(27, .semibold)).foregroundStyle(theme.ink).lineLimit(1)
                        Text(game.leagueDef?.name ?? game.league).font(.studio(22)).foregroundStyle(theme.inkMuted).lineLimit(1)
                        Spacer(minLength: 20)
                        if let result { Text(isShown ? result : "Show result").font(.studio(24, isShown ? .semibold : .medium)).foregroundStyle(isShown ? theme.ink : theme.inkMuted).monospacedDigit().lineLimit(1) }
                    }
                    .padding(.horizontal, 14).frame(height: 74).accessibilityElement(children: .combine)
                }
                .buttonStyle(SportsRowStyle())
            }
        }
        .focusSection()
    }

    private func day(_ game: SportsGame) -> String {
        guard let start = game.start else { return "" }
        return Calendar.current.isDateInToday(start) ? "Today" : Calendar.current.isDateInYesterday(start) ? "Yesterday" : start.formatted(.dateTime.weekday(.wide))
    }
}

// MARK: - Later today

struct SportsDayList: View {
    let games: [SportsGame]
    var isFinished = false
    /// The day as well as the time, for games on other days.
    var showsDay = false
    let open: (SportsGame) -> Void

    var body: some View {
        // One below the other: two columns, as on a computer, leave no room for the names at this size.
        VStack(spacing: 6) { ForEach(games, id: \.uid) { SportsDayRow(game: $0, isFinished: isFinished, showsDay: showsDay, open: open) } }.focusSection()
    }
}

/// A line of a list: lighter, with a clear edge, under the remote.
private struct SportsRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Face(configuration: configuration) }

    private struct Face: View {
        let configuration: ButtonStyle.Configuration
        @Environment(\.isFocused) private var focused
        @Environment(\.theme) private var theme
        var body: some View {
            configuration.label
                .background(focused ? theme.raised : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(theme.ink, lineWidth: 3).opacity(focused ? 1 : 0) }
                .overlay(alignment: .bottom) { Rectangle().fill(theme.edgeSoft).frame(height: 1).offset(y: 3).opacity(focused ? 0 : 1) }
                .opacity(configuration.isPressed ? 0.8 : 1)
                .animation(.studio(0.12), value: focused)
        }
    }
}

private struct SportsDayRow: View {
    let game: SportsGame
    let isFinished: Bool
    let showsDay: Bool
    let open: (SportsGame) -> Void

    var body: some View {
        Button { open(game) } label: { Words(game: game, isFinished: isFinished, showsDay: showsDay) }
            .buttonStyle(SportsRowStyle())
            .modifier(SportsGameMenu(game: game))
    }

    private struct Words: View {
        let game: SportsGame
        let isFinished: Bool
        let showsDay: Bool
        @Environment(\.theme) private var theme

        var body: some View {
            HStack(spacing: 18) {
                Text(when).font(.studio(22)).monospacedDigit().foregroundStyle(theme.inkMuted).lineLimit(1).minimumScaleFactor(0.7).frame(width: showsDay ? 270 : 118, alignment: .leading)
                swatch
                HStack(spacing: 10) {
                    if game.isNamedEvent || game.away.name.isEmpty { Text(SportsNick.title(game)).fontWeight(.semibold).lineLimit(1) }
                    else { side(game.away); Text("at").foregroundStyle(theme.inkMuted); side(game.home) }
                }
                .font(.studio(25)).foregroundStyle(theme.ink)
                Spacer(minLength: 10)
                Text(isFinished ? game.leagueDef?.name ?? game.league : game.whereText).font(.studio(21)).foregroundStyle(theme.inkMuted).lineLimit(1)
            }
            .padding(.horizontal, 14).frame(height: 74)
            .opacity(game.postponed || game.canceled ? 0.6 : 1)
            .accessibilityElement(children: .combine)
        }

        private var when: String {
            if isFinished || game.state != .pre { return SportsFormat.status(game) }
            if showsDay { return SportsFormat.status(game) }
            guard let start = game.start, game.timeSet else { return "Time TBA" }
            return start.formatted(date: .omitted, time: .shortened)
        }

        private var swatch: some View {
            Group {
                if !game.isNamedEvent, !game.away.name.isEmpty, let pair = SportsTeamPaint.pair(home: game.home, away: game.away) {
                    HStack(spacing: 0) { pair.away.color; pair.home.color }
                } else { SportsScene(item: .game(game), width: 120) }
            }
            .frame(width: 58, height: 38).clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(.white.opacity(0.18), lineWidth: 1) }
            .accessibilityHidden(true)
        }

        @ViewBuilder
        private func side(_ side: SportsSide) -> some View {
            SportsMark(side: side, size: 34)
            Text(SportsNick.of(side, league: game.league)).fontWeight(.semibold).lineLimit(1).minimumScaleFactor(0.7)
            if game.hasScore { Text(game.scoreText(side)).fontWeight(.bold).monospacedDigit() }
        }
    }
}

// MARK: - Your teams

struct SportsTeamCardGrid: View {
    let teams: [SportsTeam]
    @State private var home = SportsHomeStore.shared
    @State private var board = SportsBoardStore.shared
    @State private var favorites = SportsFavoritesStore.shared
    @State private var showsAll = false
    @Environment(\.navigate) private var navigate

    var body: some View {
        let shown = showsAll ? teams : Array(teams.prefix(8))
        VStack(alignment: .leading, spacing: 16) {
            LazyVGrid(columns: grid(4), spacing: columnGap) {
                ForEach(shown, id: \.uid) { team in
                    let card = home.cards[team.uid], live = board.live.first { favorites.followedTeam(in: $0)?.uid == team.uid }
                    Button { navigate(SportsRoutes.team(team)) } label: { SportsColorTeam(team: team, card: card, live: live, seen: board.all.first { favorites.followedTeam(in: $0)?.uid == team.uid }, failed: board.failure != nil) }
                        .buttonStyle(CardButtonStyle(focusScale: 1.05))
                        .contextMenu {
                            if let game = live ?? card?.next() { Button("Open \(live == nil ? "the next game" : "the live game")") { navigate(SportsRoutes.open(game)) } }
                            Button("Unfollow \(team.name)", role: .destructive) { favorites.toggle(team: team) }
                        }
                }
            }
            .focusSection()
            if shown.count < teams.count { SportsLinkButton(title: "Show all \(teams.count)") { showsAll = true } }
        }
    }
}

private struct SportsColorTeam: View {
    let team: SportsTeam
    let card: SportsTeamCard?
    let live: SportsGame?
    /// Any game of the board, for the team's colors before its own page has answered.
    let seen: SportsGame?
    let failed: Bool

    var body: some View {
        let paint = SportsTeamCardWords.paint(team: team, card: card, seen: live ?? seen)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 18) {
                SportsLogo(url: team.logoURL, name: team.name, size: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text(team.name).font(.studio(31, .bold)).tracking(-0.5).lineLimit(2).minimumScaleFactor(0.7)
                    Text(SportsTeamCardWords.standing(team: team, card: card)).font(.studio(21, .medium)).lineLimit(1).minimumScaleFactor(0.8)
                }
            }
            Spacer(minLength: 10)
            HStack(alignment: .bottom, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(SportsTeamCardWords.lines(team: team, card: card, live: live, failed: failed), id: \.self) { Text($0).lineLimit(1).minimumScaleFactor(0.8) }
                }
                Spacer(minLength: 4)
                HStack(spacing: 8) { ForEach(Array((card?.form ?? []).prefix(5).enumerated()), id: \.offset) { _, game in Text(game.result.rawValue).fontWeight(.bold) } }
            }
            .font(.studio(21, .medium))
        }
        .foregroundStyle(paint.ink)
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading).frame(height: 238)
        .background(paint.color)
        .accessibilityElement(children: .combine)
    }
}

/// The words on a team's card.
@MainActor
enum SportsTeamCardWords {
    static func paint(team: SportsTeam, card: SportsTeamCard?, seen: SportsGame?) -> SportsTeamPaint {
        let own = seen.map { $0.home.id == team.id ? $0.home : $0.away }
        return own.flatMap { SportsTeamPaint.team($0.color, $0.altColor) } ?? card.flatMap { SportsTeamPaint.team($0.color, $0.altColor) }
            ?? SportsFirstTeams.all.first { $0.team.uid == team.uid }.map { SportsTeamPaint($0.hex) } ?? .neutral
    }

    static func standing(team: SportsTeam, card: SportsTeamCard?) -> String {
        [card?.record.nilIfEmpty, card?.standing.nilIfEmpty].compactMap { $0 }.joined(separator: " · ").nilIfEmpty ?? SportsLeagueCatalog.league(key: team.leagueKey)?.name ?? ""
    }

    static func lines(team: SportsTeam, card: SportsTeamCard?, live: SportsGame?, failed: Bool) -> [String] {
        func against(_ game: SportsGame) -> String { "\(game.home.id == team.id ? "vs" : "at") \(SportsNick.of(game.opponent(of: team), league: game.league))" }
        var out: [String] = []
        if let live { out.append("Live \(against(live))") }
        else if let next = card?.next() { out.append(next.isLive ? "Live \(against(next))" : "\(SportsFormat.status(next)) \(against(next))") }
        if let last = card?.last, let result = last.result(for: team) {
            let word = result.letter == "W" ? "Won" : result.letter == "L" ? "Lost" : "Drew"
            out.append(SportsSettings.shared.shows(last) ? "\(word) \(result.score) \(against(last))" : "Last result hidden")
        }
        if out.isEmpty { out = [card != nil ? "No games scheduled" : failed ? "Games could not be loaded." : "Loading…"] }
        return out
    }
}

// MARK: - Coming up

struct SportsComingGrid: View {
    let items: [SportsPageItem]
    let open: (SportsPageItem) -> Void

    var body: some View {
        LazyVGrid(columns: grid(4), spacing: 40) { ForEach(items) { SportsComingTile(item: $0, open: open) } }.focusSection()
    }
}

private struct SportsComingTile: View {
    let item: SportsPageItem
    let open: (SportsPageItem) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let days = SportsPage.days(item)
        VStack(alignment: .leading, spacing: 18) {
            Button { open(item) } label: {
                Color.clear.aspectRatio(16 / 10, contentMode: .fit).overlay {
                    ZStack(alignment: .topLeading) {
                        if case .game(let game) = item, let pair = pair(game) {
                            SportsDuelScene(game: game, away: pair.away.photoTone, home: pair.home.photoTone, width: 640)
                            // Small enough to stay clear of the date above them.
                            HStack { SportsMark(side: game.away, size: 60); Spacer(); SportsMark(side: game.home, size: 60) }
                                .padding(.horizontal, 22).padding(.bottom, 14).frame(maxHeight: .infinity, alignment: .bottom)
                        } else { SportsScene(item: item, width: 640) }
                        LinearGradient(stops: [.init(color: .black.opacity(0.76), location: 0), .init(color: .black.opacity(0.35), location: 0.38), .init(color: .clear, location: 0.58)], startPoint: .top, endPoint: .bottom)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(days.month).font(.studio(23, .semibold))
                            Text(days.days).font(.studio(days.days.count > 5 ? 54 : 72, .bold)).tracking(-3).monospacedDigit().lineLimit(1)
                        }
                        .padding(.horizontal, 22).padding(.top, 16)
                    }
                    .foregroundStyle(.white)
                }
            }
            .buttonStyle(CardButtonStyle(focusScale: 1.05))
            .accessibilityLabel("\(kind), \(name), \(days.month) \(days.days)")
            .modifier(Hold(item: item))
            VStack(alignment: .leading, spacing: 4) {
                Text(kind).font(.studio(24, .semibold)).foregroundStyle(theme.ink).lineLimit(1)
                Group { Text(name); Text(place) }.lineLimit(1).minimumScaleFactor(0.85).font(.studio(21)).foregroundStyle(theme.inkMuted)
            }
        }
    }

    private struct Hold: ViewModifier {
        let item: SportsPageItem
        func body(content: Content) -> some View { if case .game(let game) = item { content.modifier(SportsGameMenu(game: game)) } else { content } }
    }

    private func pair(_ game: SportsGame) -> (home: SportsTeamPaint, away: SportsTeamPaint)? { game.isNamedEvent || game.away.name.isEmpty ? nil : SportsTeamPaint.pair(home: game.home, away: game.away) }
    private var kind: String { switch item { case .game(let g): g.leagueDef?.name ?? g.league; case .event(let e): e.discipline.name } }
    private var name: String { switch item { case .game(let g): SportsNick.title(g); case .event(let e): e.name } }
    private var place: String {
        switch item {
        case .game(let g): [g.timeSet ? g.start?.formatted(date: .omitted, time: .shortened) : nil, g.channel].compactMap { $0 }.joined(separator: " · ")
        case .event(let e): e.place
        }
    }
}

// MARK: - Ways to start

struct SportsFollowTiles: View {
    var offers = SportsFirstTeams.all
    @State private var favorites = SportsFavoritesStore.shared

    var body: some View {
        LazyVGrid(columns: grid(4), spacing: columnGap) {
            ForEach(offers) { offer in
                let paint = SportsTeamPaint(offer.hex), on = favorites.follows(teamID: offer.team.id, leagueKey: offer.team.leagueKey)
                Button { favorites.toggle(team: offer.team) } label: {
                    VStack(alignment: .leading) {
                        HStack(spacing: 14) {
                            SportsLogo(url: offer.team.logoURL, name: offer.team.name, size: 44)
                            Text(SportsNick.of(offer.team.name, league: offer.team.leagueKey)).font(.studio(28, .bold)).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        Spacer(minLength: 0)
                        HStack { Text(SportsLeagueCatalog.league(key: offer.team.leagueKey)?.name ?? ""); Spacer(); Text(on ? "Following" : "Follow") }.font(.studio(22, .medium)).lineLimit(1).minimumScaleFactor(0.75)
                    }
                    .foregroundStyle(paint.ink).padding(22).frame(maxWidth: .infinity, alignment: .leading).frame(height: 146).background(paint.color)
                }
                .buttonStyle(CardButtonStyle(focusScale: 1.05))
                .accessibilityLabel("\(offer.team.name), \(on ? "following" : "follow")")
            }
        }
        .focusSection()
    }
}

struct SportsExploreTiles: View {
    let groups: [SportsLeagueGroup]
    let pick: (SportsLeagueGroup) -> Void
    static let first = ["football", "basketball", "tennis", "soccer", "baseball", "golf", "cricket", "darts"]

    var body: some View {
        LazyVGrid(columns: grid(4), spacing: columnGap) {
            ForEach(groups) { group in
                Button { pick(group) } label: {
                    ZStack(alignment: .bottomLeading) {
                        SportsPhotoView(name: Self.photo(group.key), width: 640)
                        LinearGradient(colors: [.clear, .black.opacity(0.82)], startPoint: UnitPoint(x: 0.5, y: 0.45), endPoint: .bottom)
                        Text(Self.name(group)).font(.studio(26, .semibold)).foregroundStyle(.white).padding(20)
                    }
                    .frame(maxWidth: .infinity).frame(height: 180)
                }
                .buttonStyle(CardButtonStyle(focusScale: 1.05))
            }
        }
        .focusSection()
    }

    static func name(_ group: SportsLeagueGroup) -> String { group.key == "football" ? "American football" : group.name }
    static func photo(_ key: String) -> String {
        switch key {
        case SportsCalendarSport.ice.groupKey: "ice-figure"
        case SportsCalendarSport.snow.groupKey: "snow-gates"
        default: SportsPhoto.of(group: key)
        }
    }
}

// MARK: - The foot of the page

/// Says plainly what live games need: Pier has no channels of its own.
struct SportsLiveTVNote: View {
    @Environment(\.navigate) private var navigate
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 20) {
            Image(systemName: "tv").font(.system(size: 26)).foregroundStyle(theme.inkMuted)
            Text("Scores, schedules and standings work without a provider. Pier does not supply streams, so watching a game needs your own Live TV, M3U or Xtream source.")
                .font(.studio(23)).foregroundStyle(theme.inkMuted)
            Spacer(minLength: 20)
            Button("Set up Live TV") { navigate(.liveSources) }.buttonStyle(.studio(.secondary, size: .small))
        }
        .focusSection()
    }
}
