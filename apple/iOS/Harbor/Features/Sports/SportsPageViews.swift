import SwiftUI

// The front page of Sports: one big picture, live games in their teams' colors, today's list, your teams and what comes next.
// What goes where is decided in SportsPage; this is only how it looks.

/// What the page is drawn from.
struct SportsPageData {
    var today: [SportsGame] = []
    var upcoming: [SportsGame] = []
    var events: [SportsSkatingEvent] = []
    var hasLoaded = true
    var hasFailed = false
    var now = Date()

    /// Only one sport. Nil: all of them.
    func only(_ group: String?) -> SportsPageData {
        guard let group else { return self }
        var data = self
        data.today = today.filter { $0.group == group }; data.upcoming = upcoming.filter { $0.group == group }
        data.events = events.filter { $0.discipline.sport.groupKey == group }
        return data
    }
}

private enum Look {
    static let radius: CGFloat = 9
    static let live = Color(pier: "ff6a5c")
    /// Text over pictures grows with the phone's text size, but stays inside its picture.
    static func size(_ size: CGFloat) -> CGFloat { min(Studio.points(size), size * 1.45) }
    static func font(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font { .system(size: self.size(size), weight: weight) }
    @MainActor static func open(_ game: SportsGame) -> SportsRoute { SportsFightCards.isBout(game) ? .fightCard(game) : .game(game) }
    @MainActor static func photo(_ game: SportsGame) -> String { "sports/\(SportsPhoto.of(group: game.group, league: game.league))" }
    static func place(_ event: SportsSkatingEvent) -> String { "\(event.city), \(Locale.current.localizedString(forRegionCode: event.country) ?? event.country)" }
    static func names(_ game: SportsGame) -> String { "\(SportsPage.nickname(game.away, league: game.league)) at \(SportsPage.nickname(game.home, league: game.league))" }
    static func meta(_ game: SportsGame) -> String { [game.leagueDef?.name ?? game.league, SportsFormat.broadcasts(game, limit: 1)].compactMap { $0 }.joined(separator: " · ") }
    /// What a screen reader says: the score only where it can be seen.
    @MainActor static func said(_ game: SportsGame) -> String {
        if game.isNamedEvent { return "\(game.context?.name ?? game.title), \(SportsFormat.status(game))" }
        let score = game.state != .pre && SportsSettings.shared.shows(game)
        return "\(game.away.name)\(score ? " \(game.away.score)" : "") at \(game.home.name)\(score ? " \(game.home.score)" : ""), \(SportsFormat.status(game))"
    }
}

/// A heading with a quiet word at its end.
private struct Heading: View {
    let title: String
    var caption: String?
    var more: String?
    var route: SportsRoute?
    var action: (() -> Void)?

    var body: some View {
        StudioSectionTitle(title: title, caption: caption) {
            if let more {
                let label = Text(more).font(.studio(Studio.metaSize, .medium)).foregroundStyle(Color.inkMuted).frame(minHeight: 44).contentShape(Rectangle()).padding(.vertical, -14)
                if let route { NavigationLink(value: route) { label }.buttonStyle(StudioDimStyle()) } else if let action { Button(action: action) { label }.buttonStyle(StudioDimStyle()) }
            }
        }
    }
}

// MARK: - The top

/// "5 live now · 6 more today · Next for you: ..."
struct SportsPageSummary: View {
    let data: SportsPageData
    let next: SportsGame?

    var body: some View {
        let s = SportsPage.summary(today: data.today, upcoming: data.upcoming, events: data.events, now: data.now)
        let rest = [SportsPage.second(s), next.map { "Next for you: \($0.isNamedEvent ? $0.context?.name ?? $0.title : "\($0.away.name) at \($0.home.name)"), \(Self.when($0))" }].compactMap { $0 }
        (Text(SportsPage.first(s)).font(.studio(17, .semibold)).foregroundStyle(Color.ink)
            + Text(rest.map { " · \($0)" }.joined()).font(.studio(17)).foregroundStyle(Color.inkMuted))
            .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.page)
    }

    static func when(_ game: SportsGame) -> String {
        guard let start = game.start else { return "time to be announced" }
        let day = Calendar.current.isDateInToday(start) ? "" : abs(start.timeIntervalSinceNow) < 6 * 86400 ? start.formatted(.dateTime.weekday(.abbreviated)) : start.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return [day, game.timeSet ? start.formatted(date: .omitted, time: .shortened) : ""].filter { !$0.isEmpty }.joined(separator: " ")
    }
}

struct SportsPageTop: View {
    let top: SportsPage.Top
    var now = Date()
    /// The running order, the programme or what comes after it.
    var aside: SportsToday.Aside?
    var onRetry: () -> Void = {}

    var body: some View {
        VStack(spacing: 0) {
            switch top {
            case .item(.game(let game)):
                NavigationLink(value: Look.open(game)) { if game.isNamedEvent { SportsEventTop(item: .game(game), now: now) } else { SportsDuelTop(game: game) } }
                    .buttonStyle(StudioDimStyle()).contextMenu { SportsGameMenu(game: game) }
                    .accessibilityLabel(Look.said(game))
            case .item(.event(let event)):
                NavigationLink(value: event.discipline.sport.route) { SportsEventTop(item: .event(event), now: now) }.buttonStyle(StudioDimStyle())
            case .loading: Skeleton(radius: 12).frame(height: 260).accessibilityLabel("Loading scores")
            case .empty:
                plain("No games to show") { NavigationLink(value: SportsRoute.choose) { Text("Choose your sports") }.buttonStyle(.studio(.primary, size: .large)) }
            case .offline:
                plain("The scores can't be loaded right now") { Button("Try again", action: onRetry).buttonStyle(.studio(.primary, size: .large)) }
            }
            if let aside { SportsAsideList(aside: aside) }
        }
        .background(aside == nil ? Color.clear : Color.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal, Spacing.page)
    }

    private func plain(_ title: String, @ViewBuilder button: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            Spacer(minLength: 0)
            Text(title).font(Look.font(28)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
            button()
        }
        .padding(24).frame(maxWidth: .infinity, minHeight: 220, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// Names in their order under the big picture. The first few; the rest are one tap away.
private struct SportsAsideList: View {
    let aside: SportsToday.Aside
    @State private var showsAll = false
    private static let short = 5

    var body: some View {
        let isLong = aside.lines.count > Self.short + 1
        VStack(alignment: .leading, spacing: 0) {
            head(aside.title)
            ForEach(showsAll || !isLong ? aside.lines : Array(aside.lines.prefix(Self.short))) { row($0) }
            if isLong {
                Button { withAnimation(.studioBase) { showsAll.toggle() } } label: {
                    Text(showsAll ? "Show less" : "Show all \(aside.lines.count)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle())
            }
            if let second = aside.second { head(second); ForEach(aside.more.prefix(3)) { row($0) } }
        }
        .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, isLong && aside.second == nil ? 4 : 14)
    }

    private func head(_ title: String) -> some View {
        Text(title).font(.studio(Studio.metaSize, .semibold)).foregroundStyle(Color.inkMuted).padding(.top, 10).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
    }
    private func row(_ line: SportsToday.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            if let place = line.place { Text("\(place)").foregroundStyle(Color.inkMuted).monospacedDigit().frame(minWidth: 20, alignment: .leading) }
            Text(line.name).fontWeight(.semibold).foregroundStyle(Color.ink).frame(maxWidth: .infinity, alignment: .leading)
            if !line.note.isEmpty { Text(line.note).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(1).monospacedDigit() }
        }
        .font(.studio(Studio.bodySize)).padding(.vertical, 6).accessibilityElement(children: .combine)
    }
}

/// White on a picture, the one bright button of the page. The whole picture is the button; this shows it.
private struct TopButton: View {
    let title: String
    var body: some View {
        Text(title).font(Look.font(15)).foregroundStyle(Color(pier: "111111")).padding(.horizontal, 20).padding(.vertical, 8)
            .frame(minHeight: 46).background(Color(pier: "f5f5f6"), in: Capsule()).fixedSize().compositingGroup()
    }
}

private struct TopShape: ViewModifier {
    @Environment(\.verticalSizeClass) private var height
    func body(content: Content) -> some View {
        content.frame(maxWidth: .infinity, minHeight: height == .compact ? 220 : 250)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)).contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// The right-hand side of the picture, cut at a slant.
private struct Slant: Shape {
    func path(in r: CGRect) -> Path {
        Path { $0.move(to: CGPoint(x: r.width * 0.56, y: 0)); $0.addLine(to: CGPoint(x: r.width, y: 0)); $0.addLine(to: CGPoint(x: r.width, y: r.height)); $0.addLine(to: CGPoint(x: r.width * 0.44, y: r.height)); $0.closeSubpath() }
    }
}

/// Two teams, each half of the ground in its color.
private struct SportsDuelTop: View {
    let game: SportsGame
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let shows = SportsSettings.shared.shows(game), hasScore = game.state != .pre && !(game.home.score.isEmpty && game.away.score.isEmpty)
        let away = hasScore ? (shows ? SportsCricket.short(game.away.score) : "•") : "", home = hasScore ? (shows ? SportsCricket.short(game.home.score) : "•") : ""
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 20) { side(game.away, .leading); side(game.home, .trailing) }
            Spacer(minLength: 8)
            HStack(spacing: 20) {
                if hasScore { score(away, .leading); score(home, .trailing) } else { mark(game.away, .leading); mark(game.home, .trailing) }
            }
            Spacer(minLength: 14)
            let foot = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            foot {
                TopButton(title: "Open game")
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                HStack(spacing: 7) {
                    if game.isLive { Circle().fill(.white).frame(width: 8, height: 8) }
                    Text(SportsFormat.status(game)).font(Look.font(18)).monospacedDigit().lineLimit(2).minimumScaleFactor(0.7).multilineTextAlignment(.trailing)
                }
            }
        }
        .foregroundStyle(.white).shadow(color: .black.opacity(0.25), radius: 3, y: 1)
        .padding(20).modifier(TopShape())
        .background { ground }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    @ViewBuilder private var ground: some View {
        if let paint = SportsTeamPaint.pair(home: game.home, away: game.away) {
            ZStack {
                Color(pier: paint.away.photoTone)
                Color(pier: paint.home.photoTone).clipShape(Slant())
                PierPicture(name: Look.photo(game), isPrint: true).blendMode(.multiply)
            }
            .compositingGroup()
            .overlay { LinearGradient(colors: [.black.opacity(0.35), .clear, .black.opacity(0.25)], startPoint: .top, endPoint: .bottom) }
        } else {
            PierPicture(name: Look.photo(game)).overlay(Color.black.opacity(0.5))
        }
    }

    private func side(_ side: SportsSide, _ edge: HorizontalAlignment) -> some View {
        VStack(alignment: edge, spacing: 6) {
            if game.state != .pre { SportsLogo(url: side.logoURL, name: side.name, size: 44, portrait: side.isAthlete) }
            Text(side.name).font(Look.font(20, .bold)).lineLimit(3).minimumScaleFactor(0.6)
            if let record = side.record, !record.isEmpty { Text(record).font(Look.font(14, .medium)).opacity(0.9) }
        }
        .multilineTextAlignment(edge == .leading ? .leading : .trailing)
        .frame(maxWidth: .infinity, alignment: edge == .leading ? .leading : .trailing)
    }
    private func score(_ text: String, _ edge: Alignment) -> some View {
        let size = SportsPage.scoreSize(text, 72, 58, 38)
        return Text(text).font(.system(size: size, weight: .bold)).tracking(-size * 0.05).monospacedDigit().lineLimit(1).minimumScaleFactor(0.4).contentTransition(.numericText())
            .frame(maxWidth: .infinity, alignment: edge)
    }
    private func mark(_ side: SportsSide, _ edge: Alignment) -> some View {
        SportsLogo(url: side.logoURL, name: side.name, size: 88, portrait: side.isAthlete).frame(maxWidth: .infinity, alignment: edge)
    }
}

/// A race, a tournament or an event of the calendars, on a photo of its place.
private struct SportsEventTop: View {
    let item: SportsPageItem
    let now: Date
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Letters of the longest word: "Championships" was cut in two with very large text.
    private var longest: Int { name.split(separator: " ").map(\.count).max() ?? 0 }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let count {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(count.word).font(Look.font(17))
                    Text(count.number).font(.system(size: 64, weight: .bold)).tracking(-3).monospacedDigit().contentTransition(.numericText())
                    if let of = count.of { Text(of).font(Look.font(17)) }
                }
                .shadow(color: .black.opacity(0.45), radius: 6, y: 1)
            }
            Spacer(minLength: count == nil ? 84 : 20)
            HStack(spacing: 8) {
                if isLive { Circle().fill(.white).frame(width: 8, height: 8) }
                Text(count == nil ? kind : league).font(Look.font(17))
            }
            Text(name).font(Look.font(name.count > 26 || (typeSize.isAccessibilitySize && longest > 9) ? 26 : 36, .bold)).tracking(-0.6).fixedSize(horizontal: false, vertical: true)
            Text(line).font(Look.font(16, .medium)).fixedSize(horizontal: false, vertical: true)
            TopButton(title: "Open event").padding(.top, 8)
        }
        .multilineTextAlignment(.leading).foregroundStyle(.white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20).modifier(TopShape())
        .background {
            SportsPlacePicture(item: item, pixels: 1400)
                .overlay { LinearGradient(stops: [.init(color: .bed(0.88), location: 0), .init(color: .bed(0.55), location: 0.38), .init(color: .bed(0), location: 0.8)], startPoint: .bottom, endPoint: .top) }
                .overlay { if count != nil { LinearGradient(colors: [.bed(0.6), .bed(0)], startPoint: .topLeading, endPoint: UnitPoint(x: 0.6, y: 0.6)) } }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var isLive: Bool { switch item { case .game(let g): g.isLive; case .event(let e): e.state(at: now) == .live } }
    private var league: String { switch item { case .game(let g): g.leagueDef?.name ?? g.league; case .event(let e): e.discipline.name } }
    /// The number that matters: the lap of a race, the day of a long event.
    private var count: (word: String, number: String, of: String?)? {
        switch item {
        case .game(let g): return g.lap.map { ("Lap", "\($0)", nil) }
        case .event(let e):
            guard isLive else { return nil }
            let day = SportsToday.day(of: e, now: now)
            return day.days > 1 ? ("Day", "\(day.day)", "of \(day.days)") : nil
        }
    }
    private var kind: String {
        switch item {
        case .game(let g): [g.leagueDef?.name ?? g.league, g.isLive ? SportsFormat.status(g) : nil].compactMap { $0 }.joined(separator: " · ")
        case .event(let e): isLive ? "\(e.discipline.name) · On until \(e.endDate().addingTimeInterval(-3600).formatted(.dateTime.weekday(.wide)))" : e.discipline.name
        }
    }
    private var name: String { switch item { case .game(let g): g.context?.name ?? g.title; case .event(let e): e.name } }
    private var line: String {
        switch item {
        case .game(let g):
            let place = g.isLive ? "" : SportsFormat.status(g), first = SportsPage.leaders(g, shows: SportsSettings.shared.shows(g)).first.map { "\($0) leads" }
            return [g.isLive ? first : place, g.context?.venue].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        case .event(let e): return "\(e.wholeDates) · \(Look.place(e))"
        }
    }
}

private extension Color {
    static func bed(_ opacity: Double) -> Color { Color(pier: "060a10").opacity(opacity) }
}

/// Where it happens: the rink with its host's boards, a slope, or the sport's own photo.
private struct SportsPlacePicture: View {
    let item: SportsPageItem
    var pixels = 700

    var body: some View {
        switch item {
        case .game(let game): PierPicture(name: Look.photo(game), pixels: pixels)
        case .event(let event):
            if let rink = SportsPhoto.rink(event) {
                ZStack {
                    PierPicture(name: "sports/\(rink.hall)", pixels: pixels)
                    // The boards come on black, so only they are laid over the hall.
                    ZStack { Color(pier: rink.hex); PierPicture(name: "sports/\(rink.boards)", pixels: pixels).blendMode(.multiply) }.compositingGroup().blendMode(.screen)
                }
                .compositingGroup().scaleEffect(x: rink.isFlipped ? -1 : 1)
            } else { PierPicture(name: "sports/\(SportsPhoto.snow(event))", pixels: pixels) }
        }
    }
}

// MARK: - Also on now

/// Everything else that is on, one line each, with the number that matters in that sport.
struct SportsAlsoOnNow: View {
    let items: [SportsOnNow]
    /// Nothing is on top of the page, or what is there hasn't started.
    var isAlso = true
    let now: Date
    @State private var showsAll = false
    private static let limit = 6

    var body: some View {
        let isLong = items.count > Self.limit + 1
        VStack(alignment: .leading, spacing: 4) {
            Heading(title: isAlso ? "Also on now" : "On now", more: "All live", route: .schedule).padding(.bottom, 4)
            ForEach(showsAll || !isLong ? items : Array(items.prefix(Self.limit))) { SportsNowRow(item: $0, now: now) }
            if isLong {
                Button { withAnimation(.studioBase) { showsAll.toggle() } } label: {
                    Text(showsAll ? "Show less" : "Show all \(items.count)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle()).padding(.horizontal, Spacing.page)
            }
        }
    }
}

private struct SportsNowRow: View {
    let item: SportsOnNow
    let now: Date
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        switch item {
        case .item(.game(let game)): NavigationLink(value: Look.open(game)) { line }.buttonStyle(StudioDimStyle()).contextMenu { SportsGameMenu(game: game) }.accessibilityLabel(Look.said(game))
        case .item(.event(let event)): NavigationLink(value: event.discipline.sport.route) { line }.buttonStyle(StudioDimStyle())
        case .match(let match): NavigationLink(value: SportsRoute.esports(match)) { line }.buttonStyle(StudioDimStyle()).contextMenu { SportsEsportsMenu(match: match) }
        }
    }

    private var line: some View {
        VStack(spacing: 0) {
            let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                mark.frame(width: 52, height: 36).clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous)).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) { words }.frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 3) { status }.frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : 104, alignment: typeSize.isAccessibilitySize ? .leading : .trailing)
            }
            .padding(.vertical, 10).frame(minHeight: 60)
            Rectangle().fill(Color.ink.opacity(0.08)).frame(height: 1)
        }
        .padding(.horizontal, Spacing.page).contentShape(Rectangle())
    }

    @ViewBuilder private var mark: some View {
        switch item {
        case .match: PierPicture(name: "sports/\(SportsPhoto.of(group: "esports"))", pixels: 200)
        case .item(.event(let event)): SportsPlacePicture(item: .event(event), pixels: 200)
        case .item(.game(let game)):
            if !game.isNamedEvent, let paint = SportsTeamPaint.pair(home: game.home, away: game.away) {
                HStack(spacing: 0) { Color(pier: paint.away.hex); Color(pier: paint.home.hex) }.overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(.white.opacity(0.1)))
            } else { PierPicture(name: Look.photo(game), pixels: 200) }
        }
    }

    @ViewBuilder private var words: some View {
        switch item {
        case .item(.game(let game)):
            let shows = SportsSettings.shared.shows(game)
            if game.isNamedEvent {
                name(game.context?.name ?? game.title)
                if let first = SportsPage.leaders(game, shows: shows).first { note("\(first) leads") }
                else if game.isFieldEvent, !shows { note("Order hidden") }
                else if !game.isFieldEvent, !game.away.name.isEmpty { note("\(game.home.name) and \(game.away.name)") }
            } else {
                ForEach([game.away, game.home], id: \.name) { side in
                    HStack(spacing: 8) {
                        name(SportsPage.nickname(side, league: game.league))
                        Spacer(minLength: 4)
                        Text(shows ? SportsCricket.short(side.score) : "•").font(.studio(17, .bold)).monospacedDigit().foregroundStyle(Color.ink).lineLimit(1).contentTransition(.numericText())
                    }
                }
            }
        case .item(.event(let event)):
            name(event.fullName)
            note([Look.place(event), event.detail].compactMap { $0 }.joined(separator: " · "))
        case .match(let match):
            ForEach(Array(match.teams.enumerated()), id: \.offset) { _, team in
                HStack(spacing: 8) {
                    name(team.name)
                    Spacer(minLength: 4)
                    maps(team, match)
                    Text(SportsSettings.shared.hidesScores ? "•" : team.score.map(String.init) ?? "–").font(.studio(17, .bold)).monospacedDigit().foregroundStyle(Color.ink)
                }
            }
        }
    }

    /// One mark for every map needed to win, filled when it is won.
    @ViewBuilder private func maps(_ team: SportsEsportsTeam, _ match: SportsEsportsMatch) -> some View {
        let need = match.bestOf.map { ($0 + 1) / 2 } ?? 0
        if need > 1, need < 6, !SportsSettings.shared.hidesScores, match.title != .dota2 {
            HStack(spacing: 3) { ForEach(0 ..< need, id: \.self) { Capsule().fill($0 < team.score ?? 0 ? Color.ink : Color.ink.opacity(0.2)).frame(width: 9, height: 4) } }.accessibilityHidden(true)
        }
    }

    @ViewBuilder private var status: some View {
        switch item {
        case .item(.game(let game)):
            live(game.lap.map { "Lap \($0)" } ?? SportsFormat.status(game))
            note(game.leagueDef?.name ?? game.league)
        case .item(.event(let event)):
            let day = SportsToday.day(of: event, now: now)
            live(day.days > 1 ? "Day \(day.day) of \(day.days)" : "Today")
            if day.days > 1, day.days <= 10 {
                HStack(spacing: 3) { ForEach(1 ... day.days, id: \.self) { Capsule().fill($0 == day.day ? Look.live : Color.ink.opacity($0 < day.day ? 0.55 : 0.18)).frame(width: 7, height: 4) } }.accessibilityHidden(true)
            }
        case .match(let match):
            live("Live")
            note(match.title.name)
        }
    }

    private func name(_ text: String) -> some View { Text(text).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).lineLimit(typeSize.isAccessibilitySize ? nil : 2).multilineTextAlignment(.leading) }
    private func note(_ text: String) -> some View { Text(text).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(typeSize.isAccessibilitySize ? nil : 1) }
    private func live(_ text: String) -> some View { Text(text).font(.studio(Studio.metaSize, .semibold)).foregroundStyle(Look.live).monospacedDigit().lineLimit(2).multilineTextAlignment(.trailing) }
}

// MARK: - The title race

/// The drivers' championship as a race: how far everyone is behind the leader.
struct SportsTitleTable: View {
    let race: SportsTitleRace.Shown
    /// The table would give away a result.
    let isHidden: Bool
    @State private var showsAll = false
    @State private var askedFor: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let limit = 8

    var body: some View {
        if let first = race.rows.first {
            let lead = max(first.points, 1), covered = isHidden && askedFor != race.stage
            VStack(alignment: .leading, spacing: 4) {
                Heading(title: race.isOver ? "How the title was won" : "Title race", caption: race.isCounting ? "Formula 1, if the race ended now" : "Formula 1, \(race.year)").padding(.bottom, 4)
                if covered {
                    Button("Show standings") { withAnimation(.studioBase) { askedFor = race.stage } }.buttonStyle(.studio(.secondary, size: .small)).padding(.horizontal, Spacing.page)
                } else {
                    ForEach(showsAll ? race.rows : Array(race.rows.prefix(Self.limit))) { row($0, lead) }
                    if race.rows.count > Self.limit {
                        Button { withAnimation(.studioBase) { showsAll.toggle() } } label: {
                            Text(showsAll ? "Show less" : "Show all \(race.rows.count)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(StudioDimStyle()).padding(.horizontal, Spacing.page)
                    }
                }
            }
        }
    }

    private func row(_ row: SportsToday.TitleRow, _ lead: Double) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(row.place)").font(.studio(Studio.bodySize)).foregroundStyle(Color.inkMuted).monospacedDigit().frame(minWidth: 22, alignment: .leading)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(row.name).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    if row.move != 0 { Text("\(row.move > 0 ? "▲" : "▼")\(abs(row.move))").font(.studio(Studio.microSize, .semibold)).foregroundStyle(Color.inkMuted).accessibilityLabel("\(row.move > 0 ? "up" : "down") \(abs(row.move))") }
                    if !typeSize.isAccessibilitySize { Text(row.team).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(1).layoutPriority(-1) }
                }
                GeometryReader { area in
                    HStack(spacing: 0) {
                        Rectangle().fill(Color.ink.opacity(0.55)).frame(width: area.size.width * (row.points - row.gain) / lead)
                        if row.gain > 0 { Rectangle().fill(Color.ink).frame(width: area.size.width * row.gain / lead) }
                    }
                    .frame(height: 4).clipShape(Capsule())
                }
                .frame(height: 4).accessibilityHidden(true)
            }
            VStack(alignment: .trailing, spacing: 2) {
                Text(SportsToday.points(row.points)).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink)
                Text(row.place == 1 ? "Leader" : "−\(SportsToday.points(lead - row.points))").font(.studio(Studio.microSize)).foregroundStyle(Color.inkSubtle)
            }
            .monospacedDigit().frame(minWidth: 48, alignment: .trailing)
        }
        .padding(.vertical, 7).padding(.horizontal, Spacing.page).accessibilityElement(children: .combine)
    }
}

// MARK: - While you were away

/// Finished events, by name only. Each result waits to be asked for.
struct SportsMissedRows: View {
    let games: [SportsGame]
    @State private var shown: Set<String> = []
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Heading(title: "While you were away", caption: "Results stay hidden until you ask.").padding(.bottom, 4)
            ForEach(games, id: \.uid) { game in
                VStack(spacing: 0) {
                    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
                    layout {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(game.isNamedEvent ? game.context?.name ?? game.title : Look.names(game)).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.leading)
                            Text([day(game), game.leagueDef?.name ?? game.league].joined(separator: " · ")).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if let result = SportsToday.result(game) {
                            if shown.contains(game.uid) {
                                Text(result).font(.studio(Studio.labelSize, .semibold)).foregroundStyle(Color.ink).monospacedDigit().multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                            } else {
                                Button("Show result") { Haptics.select(); SportsSettings.shared.revealed.insert(game.uid); withAnimation(.studioBase) { _ = shown.insert(game.uid) } }
                                    .buttonStyle(.studio(.secondary, size: .small)).accessibilityLabel("Show the result of \(game.isNamedEvent ? game.context?.name ?? game.title : Look.names(game))")
                            }
                        }
                    }
                    .padding(.vertical, 10).frame(minHeight: 60)
                    Rectangle().fill(Color.ink.opacity(0.08)).frame(height: 1)
                }
                .padding(.horizontal, Spacing.page)
            }
        }
    }

    private func day(_ game: SportsGame) -> String {
        guard let start = game.start else { return "" }
        return Calendar.current.isDateInToday(start) ? "Today" : Calendar.current.isDateInYesterday(start) ? "Yesterday" : start.formatted(.dateTime.weekday(.wide))
    }
}

// MARK: - Today

struct SportsTodayRows: View {
    let games: [SportsGame]
    let now: Date
    @State private var showsAll = false
    @State private var showsFinished = false
    private static let limit = 6

    var body: some View {
        let day = SportsDayTimeline(SportsFightCards.collapsed(games), now: now), coming = day.later + day.anytime
        let shown = showsAll ? coming : SportsDayTimeline.short(coming, limit: Self.limit, keeps: SportsFavoritesStore.shared.involvesFollowedTeam)
        if !coming.isEmpty || !day.earlier.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Heading(title: coming.isEmpty ? "Today" : "Later today", caption: day.later.first?.start.map { "Next, \(SportsToday.until($0, now: now))" }, more: "Full schedule", route: .schedule).padding(.bottom, 4)
                ForEach(shown, id: \.uid) { SportsTodayRow(game: $0) }
                if shown.count < coming.count { fold("Show all \(coming.count)", isOpen: false) { showsAll = true } }
                if !day.earlier.isEmpty {
                    fold("Finished today \(day.earlier.count)", isOpen: showsFinished) { showsFinished.toggle() }
                    if showsFinished { ForEach(day.earlier, id: \.uid) { SportsTodayRow(game: $0) } }
                }
            }
        }
    }

    private func fold(_ title: String, isOpen: Bool, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(.studioBase) { action() } } label: {
            HStack(spacing: 7) { Text(title); Image(systemName: isOpen ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)) }
                .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(StudioDimStyle()).padding(.horizontal, Spacing.page)
    }
}

private struct SportsTodayRow: View {
    let game: SportsGame
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let isOff = game.postponed || game.canceled
        NavigationLink(value: Look.open(game)) {
            VStack(spacing: 0) {
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
                layout {
                    Text(when).font(.studio(Studio.labelSize)).monospacedDigit().foregroundStyle(Color.inkMuted).lineLimit(2).minimumScaleFactor(0.8)
                        .frame(width: typeSize.isAccessibilitySize ? nil : 66, alignment: .leading)
                    swatch.frame(width: 40, height: 28).clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).lineLimit(typeSize.isAccessibilitySize ? nil : 2).multilineTextAlignment(.leading)
                        Text(Look.meta(game)).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 9).frame(minHeight: 57)
                Rectangle().fill(Color.ink.opacity(0.08)).frame(height: 1)
            }
            .contentShape(Rectangle()).opacity(isOff ? 0.6 : 1)
        }
        .buttonStyle(StudioDimStyle()).contextMenu { SportsGameMenu(game: game) }
        .padding(.horizontal, Spacing.page).accessibilityLabel(Look.said(game))
    }

    private var when: String {
        if game.postponed { return "Postponed" }
        if game.canceled { return "Canceled" }
        guard game.state == .pre else { return game.detail.isEmpty ? "Final" : game.detail }
        guard let start = game.start, game.timeSet else { return "Time TBA" }
        return start.formatted(date: .omitted, time: .shortened)
    }
    private var title: String {
        if game.isNamedEvent { return game.context?.name ?? game.title }
        guard game.isPlayed, !game.home.score.isEmpty, SportsSettings.shared.shows(game) else { return Look.names(game) }
        return "\(SportsPage.nickname(game.away, league: game.league)) \(SportsCricket.short(game.away.score)), \(SportsPage.nickname(game.home, league: game.league)) \(SportsCricket.short(game.home.score))"
    }
    @ViewBuilder private var swatch: some View {
        if !game.isNamedEvent, let paint = SportsTeamPaint.pair(home: game.home, away: game.away) {
            HStack(spacing: 0) { Color(pier: paint.away.hex); Color(pier: paint.home.hex) }.overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(.white.opacity(0.1)))
        } else { PierPicture(name: Look.photo(game), pixels: 200) }
    }
}

// MARK: - Your teams

struct SportsTeamCards: View {
    let teams: [SportsTeam]
    let cards: [String: SportsTeamCard]
    let live: [SportsGame]
    /// Followed esports teams stand in the same row.
    var clubs: [SportsEsportsClub] = []

    var body: some View {
        VStack(alignment: .leading, spacing: Studio.headerGap) {
            Heading(title: "Your teams", more: "Edit", route: .manage)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(teams, id: \.uid) { team in
                        NavigationLink(value: SportsRoute.team(team)) { SportsColorCard(team: team, card: cards[team.uid], live: live.first { [$0.home.id, $0.away.id].contains(team.id) && $0.leagueDef?.key == team.leagueKey }) }
                            .buttonStyle(.pressScale)
                            .contextMenu { Button("Unfollow \(team.name)", systemImage: "star.slash", role: .destructive) { SportsFavoritesStore.shared.toggle(team: team) } }
                    }
                    ForEach(clubs) { SportsEsportsTeamTile(club: $0) }
                }
                .padding(.horizontal, Spacing.page)
            }
            .scrollClipDisabled()
        }
    }
}

private struct SportsColorCard: View {
    let team: SportsTeam
    let card: SportsTeamCard?
    let live: SportsGame?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let paint = SportsTeamPaint.team(card?.color ?? "", card?.altColor ?? "") ?? .neutral, hides = SportsSettings.shared.hidesScores
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 11) {
                SportsLogo(url: team.logoURL, name: team.name, size: 36).shadow(color: .white.opacity(0.35), radius: 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(team.name).font(Look.font(team.name.count > 22 ? 17 : 20, .bold)).lineLimit(2).minimumScaleFactor(0.75)
                    Text(about).font(Look.font(13.5, .medium)).lineLimit(typeSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.8)
                }
            }
            Spacer(minLength: 12)
            Text(next).lineLimit(2)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let last { Text(last).lineLimit(typeSize.isAccessibilitySize ? 2 : 1) }
                Spacer(minLength: 0)
                if !hides, let form = card?.form.prefix(5), !form.isEmpty {
                    Text(form.map(\.result.rawValue).joined(separator: " ")).fontWeight(.bold).fixedSize().accessibilityLabel("Last results: \(form.map(\.result.rawValue).joined(separator: ", "))")
                }
            }
        }
        .font(Look.font(14, .medium)).multilineTextAlignment(.leading)
        .foregroundStyle(paint.hasWhiteText ? Color.white : .black)
        .padding(16).frame(width: 300, alignment: .leading).frame(minHeight: 164)
        .background(Color(pier: paint.hex), in: RoundedRectangle(cornerRadius: Look.radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Look.radius, style: .continuous).strokeBorder(.white.opacity(0.08)))
        .accessibilityElement(children: .combine)
    }

    private var about: String {
        let own = [card?.record, card?.standing].compactMap { $0 }.filter { !$0.isEmpty }
        return own.isEmpty ? SportsLeagueCatalog.league(key: team.leagueKey)?.name ?? "" : own.joined(separator: " · ")
    }
    private func against(_ game: SportsGame) -> String {
        let atHome = game.home.id == team.id || game.home.name == team.name
        return "\(atHome ? "vs" : "at") \(SportsPage.nickname(game.opponent(of: team), league: game.league))"
    }
    private var next: String {
        if let live { return "Live \(against(live))" }
        guard let card else { return "Loading its games" }
        guard let game = card.next() else { return "No fixtures scheduled" }
        return game.isLive ? "Live \(against(game))" : "\(game.start.map { Calendar.current.isDateInToday($0) } == true ? "Today " : "")\(SportsPageSummary.when(game)) \(against(game))"
    }
    private var last: String? {
        guard let game = card?.last, let result = game.result(for: team) else { return nil }
        guard SportsSettings.shared.shows(game) else { return "Last result hidden" }
        return "\(result.letter == "W" ? "Won" : result.letter == "L" ? "Lost" : "Drew") \(result.score) \(against(game))"
    }
}

/// Shown until a team is followed. The eight are the same on every device.
struct SportsFollowTiles: View {
    let onDone: () -> Void
    @State private var favorites = SportsFavoritesStore.shared
    @Environment(\.dynamicTypeSize) private var typeSize

    struct Offer { let tag, id, name, abbr, path, hex: String }
    static let offers = [
        Offer(tag: "NBA", id: "13", name: "Los Angeles Lakers", abbr: "LAL", path: "nba/500/lal", hex: "552583"),
        Offer(tag: "NFL", id: "12", name: "Kansas City Chiefs", abbr: "KC", path: "nfl/500/kc", hex: "e31837"),
        Offer(tag: "EPL", id: "359", name: "Arsenal", abbr: "ARS", path: "soccer/500/359", hex: "e20520"),
        Offer(tag: "NHL", id: "1", name: "Boston Bruins", abbr: "BOS", path: "nhl/500/bos", hex: "fdb71a"),
        Offer(tag: "EPL", id: "382", name: "Manchester City", abbr: "MNC", path: "soccer/500/382", hex: "99c5ea"),
        Offer(tag: "NFL", id: "26", name: "Seattle Seahawks", abbr: "SEA", path: "nfl/500/sea", hex: "002a5c"),
        Offer(tag: "GER", id: "124", name: "Borussia Dortmund", abbr: "DOR", path: "soccer/500/124", hex: "ffee00"),
        Offer(tag: "NBA", id: "9", name: "Golden State Warriors", abbr: "GS", path: "nba/500/gs", hex: "fdb927"),
    ]

    /// Teams of the leagues somebody follows, and of no others.
    static func offered(_ leagues: [SportsLeague]) -> [Offer] { SportsToday.offers(offers, league: { SportsLeagueCatalog.league(tag: $0.tag)?.key }, followed: leagues) }

    var body: some View {
        VStack(alignment: .leading, spacing: Studio.headerGap) {
            if favorites.teams.isEmpty && SportsEsportsStore.shared.teams.isEmpty { Heading(title: "Follow a team", caption: "Its games come first here.", more: "All teams", route: .search) }
            else { Heading(title: "Follow a team", more: "Done", action: onDone) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 156), spacing: 12)], spacing: 12) {
                ForEach(Self.offered(favorites.leagues), id: \.name) { offer in if let league = SportsLeagueCatalog.league(tag: offer.tag) { tile(offer, league) } }
            }
            .padding(.horizontal, Spacing.page)
            if !(favorites.teams.isEmpty && SportsEsportsStore.shared.teams.isEmpty) {
                NavigationLink(value: SportsRoute.search) { Text("All teams") }.buttonStyle(.studio(.secondary, size: .small)).padding(.horizontal, Spacing.page)
            }
        }
    }

    private func tile(_ offer: Offer, _ league: SportsLeague) -> some View {
        let team = SportsTeam(id: offer.id, leagueKey: league.key, group: league.group, name: offer.name, abbr: offer.abbr, logo: "https://a.espncdn.com/i/teamlogos/\(offer.path).png")
        let on = favorites.follows(teamID: team.id, leagueKey: team.leagueKey), paint = SportsTeamPaint(offer.hex)
        let name = SportsPage.nickname(SportsSide(name: offer.name), league: offer.tag)
        return Button { Haptics.select(); favorites.toggle(team: team) } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 9) {
                    SportsLogo(url: team.logoURL, name: team.name, size: 26).shadow(color: .white.opacity(0.35), radius: 1)
                    Text(name).font(Look.font(name.count > 10 ? 15 : 17, .bold)).lineLimit(2).minimumScaleFactor(0.75).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    Text(league.name).lineLimit(1).minimumScaleFactor(0.75)
                    Spacer(minLength: 4)
                    Text(on ? "Following" : "Follow").fontWeight(.semibold).fixedSize()
                }
                .font(Look.font(13, .medium))
            }
            .foregroundStyle(paint.hasWhiteText ? Color.white : .black)
            .padding(13).frame(maxWidth: .infinity, minHeight: 104, alignment: .leading)
            .background(Color(pier: paint.hex), in: RoundedRectangle(cornerRadius: Look.radius, style: .continuous))
        }
        .buttonStyle(.pressScale)
        .accessibilityLabel("\(on ? "Unfollow" : "Follow") \(team.name), \(league.name)").accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Coming up

struct SportsComingCards: View {
    let items: [SportsPageItem]
    @State private var showsAll = false
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let limit = 6

    var body: some View {
        let shown = showsAll ? items : Array(items.prefix(Self.limit))
        VStack(alignment: .leading, spacing: Studio.headerGap) {
            Heading(title: "Coming up", more: items.count > Self.limit ? (showsAll ? "Show less" : "Show all \(items.count)") : nil) { withAnimation(.studioBase) { showsAll.toggle() } }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 156), spacing: 12, alignment: .top)], alignment: .leading, spacing: 20) {
                ForEach(shown) { item in
                    switch item {
                    case .game(let game): NavigationLink(value: Look.open(game)) { SportsComingCard(item: item) }.buttonStyle(.pressScale).contextMenu { SportsGameMenu(game: game) }
                    case .event(let event): NavigationLink(value: event.discipline.sport.route) { SportsComingCard(item: item) }.buttonStyle(.pressScale)
                    }
                }
            }
            .padding(.horizontal, Spacing.page)
        }
    }
}

private struct SportsComingCard: View {
    let item: SportsPageItem

    var body: some View {
        let date = SportsPage.days(item)
        VStack(alignment: .leading, spacing: 3) {
            picture.aspectRatio(16 / 10, contentMode: .fit)
                .overlay { LinearGradient(stops: [.init(color: Color(pier: "04080e").opacity(0.78), location: 0), .init(color: Color(pier: "04080e").opacity(0.35), location: 0.38), .init(color: .clear, location: 0.62)], startPoint: .top, endPoint: .bottom) }
                .overlay(alignment: .topLeading) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(date.month).font(.system(size: 14, weight: .semibold))
                        Text(date.days).font(.system(size: date.days.count > 5 ? 21 : 28, weight: .bold)).tracking(-0.8)
                    }
                    .lineLimit(1).foregroundStyle(.white).padding(.horizontal, 12).padding(.vertical, 10)
                }
                .overlay(alignment: .bottomLeading) { logos.padding(11) }
                .clipShape(RoundedRectangle(cornerRadius: Look.radius, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Look.radius, style: .continuous).strokeBorder(.white.opacity(0.08)))
                .padding(.bottom, 5)
            Text(title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).lineLimit(2)
            Text(line).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(2)
            Text(place).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).lineLimit(1)
        }
        .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(date.month) \(date.days), \(title), \(line), \(place)")
    }

    @ViewBuilder private var picture: some View {
        if case .game(let g) = item, !g.isNamedEvent, let paint = SportsTeamPaint.pair(home: g.home, away: g.away) {
            ZStack { Color(pier: paint.away.photoTone); Color(pier: paint.home.photoTone).clipShape(Slant()); PierPicture(name: Look.photo(g), pixels: 700, isPrint: true).blendMode(.multiply) }.compositingGroup()
        } else { SportsPlacePicture(item: item) }
    }
    @ViewBuilder private var logos: some View {
        if case .game(let g) = item, !g.isNamedEvent {
            HStack(spacing: 8) { ForEach([g.away, g.home], id: \.name) { SportsLogo(url: $0.logoURL, name: $0.name, size: 28, portrait: $0.isAthlete).shadow(color: .black.opacity(0.4), radius: 2) } }
        }
    }
    private var title: String { switch item { case .game(let g): g.leagueDef?.name ?? g.league; case .event(let e): e.discipline.name } }
    private var line: String { switch item { case .game(let g): g.isNamedEvent ? g.context?.name ?? g.title : Look.names(g); case .event(let e): e.name } }
    private var place: String {
        switch item {
        case .game(let g): g.timeSet ? g.start?.formatted(date: .omitted, time: .shortened) ?? "" : "Time TBA"
        case .event(let e): Look.place(e)
        }
    }
}
