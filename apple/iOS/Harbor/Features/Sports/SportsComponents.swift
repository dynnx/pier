import SwiftUI

/// Text helpers shared by the Sports screens.
enum SportsFormat {
    /// "7:30 PM" today, "Sat, Dec 13 · 7:30 PM" otherwise.
    static func start(_ date: Date, now: Date = Date()) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDate(date, inSameDayAs: now) { return time }
        if Calendar.current.isDateInTomorrow(date) { return "Tomorrow · \(time)" }
        return "\(date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())) · \(time)"
    }

    static func day(_ date: Date) -> String {
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInTomorrow(date) { return "Tomorrow" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    /// The status line for a game: the feed's clock while live, the local start time before, the feed's result after.
    static func status(_ game: SportsGame) -> String {
        switch game.state {
        case .live: return game.detail.isEmpty ? "Live" : game.detail
        case .pre:
            if let date = game.start, !game.timeSet { return "\(day(date)) · time TBD" }
            return game.start.map { start($0) } ?? (game.detail.isEmpty ? "Scheduled" : game.detail)
        case .post: return game.detail.isEmpty ? "Final" : game.detail
        }
    }

    /// Round, draw and venue already on the scoreboard, without the feed's filler values.
    static func stage(_ game: SportsGame) -> String? {
        let filler: Set<String> = ["standard", "std", "regular season", "0"]
        var parts: [String] = []
        for raw in [game.context?.round ?? "", game.context?.draw ?? ""] {
            let value = raw.trimmingCharacters(in: .whitespaces)
            if value.isEmpty || filler.contains(value.lowercased()) || (value.count <= 2 && Int(value) != nil) || parts.contains(value) { continue }
            parts.append(value)
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func broadcasts(_ game: SportsGame, limit: Int = 3) -> String? {
        var seen = Set<String>()
        let names = game.broadcasts.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && seen.insert($0).inserted }
        return names.isEmpty ? nil : names.prefix(limit).joined(separator: " · ")
    }

    static func monogram(_ name: String) -> String {
        let words = name.split(separator: " ").filter { $0.first?.isLetter == true || $0.first?.isNumber == true }
        if words.count >= 2 { return String(words.prefix(2).compactMap(\.first)).uppercased() }
        return String(name.prefix(2)).uppercased()
    }
}

// MARK: The calm look

extension Font.Weight {
    /// Studio has no bold or heavy type; the classic look keeps both.
    @MainActor static var sportsBold: Font.Weight { Studio.wins(.sports) ? .semibold : .bold }
    @MainActor static var sportsHeavy: Font.Weight { Studio.wins(.sports) ? .semibold : .heavy }
}

extension Font {
    /// A heading inside a Sports page: the classic size, or Studio's section size.
    @MainActor static func sportsHeading(_ size: CGFloat, weight: Font.Weight? = nil) -> Font {
        if Studio.wins(.sports) { return .studio(Studio.sectionSize, .semibold) }
        return weight.map { .display(size, weight: $0) } ?? .display(size)
    }
}

/// Letters drawn at one size: as they are at the usual text sizes, and up to half as large again at the accessibility sizes,
/// where whatever stands around them grows as much.
enum SportsType {
    static var growth: CGFloat {
        let now = UIFontMetrics.default.scaledValue(for: 15) / 15
        return now > 1.4 ? min(now, 1.5) : 1
    }
    /// The names of the two sides of a game follow the phone's text size, as every other text of the look does.
    @MainActor static func name(_ size: CGFloat) -> CGFloat { Studio.wins(.sports) ? Studio.points(size) : Font.displayPoints(size) }
}

extension Font {
    static func sports(_ size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> Font { .system(size: size * SportsType.growth, weight: weight, design: design) }
}

extension WholeWords {
    init(_ text: String, sports size: CGFloat, _ weight: Font.Weight = .regular, isNarrow: Bool = false) {
        self.init(text, points: size * SportsType.growth, isNarrow: isNarrow) { .system(size: $0, weight: weight) }
    }
}

private struct SportsLines: ViewModifier {
    let count: Int, reservesSpace: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        if typeSize.isAccessibilitySize { content.lineLimit(nil).fixedSize(horizontal: false, vertical: true) } else { content.lineLimit(count, reservesSpace: reservesSpace) }
    }
}

private struct SportsTile: ViewModifier {
    let width: CGFloat, height: CGFloat?, alignment: Alignment
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        if typeSize.isAccessibilitySize {
            content.frame(width: min(width * SportsType.growth, 288), alignment: alignment).frame(minHeight: height, maxHeight: .infinity, alignment: alignment)
        } else { content.frame(width: width, height: height, alignment: alignment) }
    }
}

extension View {
    /// At most this many lines, and as many as it takes at the accessibility sizes.
    func sportsLines(_ count: Int, reservesSpace: Bool = false) -> some View { modifier(SportsLines(count: count, reservesSpace: reservesSpace)) }
    /// The size of a tile in a `SportsRail`. At the accessibility sizes it is wider, and as tall as the tallest of the row.
    func sportsTile(width: CGFloat, height: CGFloat? = nil, alignment: Alignment = .topLeading) -> some View { modifier(SportsTile(width: width, height: height, alignment: alignment)) }
}

/// Tiles side by side in a sideways scroll. A lazy row is only as tall as its first tile, so at the accessibility sizes,
/// where words take the lines they need, all of them are laid out.
struct SportsRail<Content: View>: View {
    var isLazy = true
    var alignment = VerticalAlignment.center
    var spacing: CGFloat = SportsGap.rail
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            HStack(alignment: .top, spacing: spacing) { content() }.fixedSize(horizontal: false, vertical: true)
        } else if isLazy { LazyHStack(alignment: alignment, spacing: spacing) { content() } } else { HStack(alignment: alignment, spacing: spacing) { content() } }
    }
}

/// Words with a number or a short word after them. At the accessibility sizes that goes under them where the words
/// would have to break or shrink beside it.
struct SportsBeside<Words: View, Numbers: View>: View {
    var alignment = VerticalAlignment.center
    var spacing: CGFloat = 10
    var gap: CGFloat = 6
    /// The number stands at the end of the row, not right after the words.
    var spreads = true
    @ViewBuilder let words: () -> Words
    @ViewBuilder let numbers: () -> Numbers
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                side
                VStack(alignment: .leading, spacing: 4) { words(); numbers() }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
            }
        } else { side }
    }

    private var side: some View {
        HStack(alignment: alignment, spacing: spacing) {
            words()
            if spreads { Spacer(minLength: gap) }
            numbers()
        }
    }
}

extension Font.Design {
    @MainActor static var sportsRounded: Font.Design { Studio.wins(.sports) ? .default : .rounded }
}

extension View {
    /// The Sports card: flat and without an edge in Studio.
    @ViewBuilder
    func sportsCard(fill: Color = .surface) -> some View {
        if Studio.wins(.sports) { background(fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous)) } else { harborCard(fill: fill) }
    }
}

/// Distances that differ between the two looks.
@MainActor
enum SportsGap {
    /// Between cards in a sideways row.
    static var rail: CGFloat { Studio.wins(.sports) ? Studio.cardGap : Spacing.rail }
    /// Between a section's name and what it holds.
    static var heading: CGFloat { Studio.wins(.sports) ? Studio.headerGap : 10 }
}

/// One result as a letter: calm square, the letter in the colour of the result.
struct SportsResultMark: View {
    let letter: String
    /// Nil for a draw.
    let won: Bool?

    var body: some View {
        Text(letter).font(.studio(10.5, .semibold))
            .foregroundStyle(won == true ? Color.success : won == false ? Color.danger : Color.inkMuted)
            .frame(width: 20, height: 20).background(Studio.wash, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

/// The small red "Live" pill.
struct SportsLivePill: View {
    var text = "Live"

    var body: some View {
        Text(text).font(.studio(Studio.microSize, .semibold)).foregroundStyle(.white).lineLimit(1)
            .padding(.horizontal, 7).padding(.vertical, 2.5)
            .background(Color.danger, in: Capsule())
            .fixedSize()
    }
}

/// A section's name in Studio: a short note sits beside it, a long one under it, and "See all" on the right when it leads somewhere.
struct SportsSectionTitle: View {
    let title: String
    var note: String? = nil
    var route: SportsRoute? = nil

    private var isLong: Bool { title.count + (note?.count ?? 0) > 40 }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            StudioSectionTitle(title: title, caption: isLong ? nil : note) {
                if let route {
                    NavigationLink(value: route) { StudioSeeAll() }.buttonStyle(StudioDimStyle()).accessibilityLabel("See all, \(title)")
                }
            }
            if isLong, let note {
                Text(note).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true).padding(.horizontal, Spacing.page)
            }
        }
    }
}

extension View {
    /// The page's name in the bar. In Studio it shows there only after the page's own title has scrolled away.
    @ViewBuilder
    func sportsBarTitle(_ title: String) -> some View {
        if Studio.wins(.sports) { studioBarTitle(title) } else { navigationTitle(title) }
    }
}

extension View {
    /// A list of rows: a card in the classic look, plain rows on the page in Studio.
    @ViewBuilder
    func sportsPlainList() -> some View {
        if Studio.wins(.sports) { padding(.horizontal, 4) } else { sportsCard().padding(.horizontal, Spacing.page) }
    }
}

/// A faint line between rows.
struct SportsLine: View {
    var body: some View { Rectangle().fill(Color.ink.opacity(0.07)).frame(height: 1) }
}

/// One side of a game: logo, name, score.
struct SportsSideLine: View {
    let game: SportsGame
    let side: SportsSide
    var logo: CGFloat = 24
    /// Over the whole width a long name takes the lines it needs. The cards of a sideways row are equally tall and keep one.
    var isRow = false

    private var shows: Bool { SportsSettings.shared.shows(game) }
    private var loses: Bool { game.state == .post && shows && !side.winner && (game.home.winner || game.away.winner) }

    var body: some View {
        HStack(spacing: 10) {
            SportsLogo(url: side.logoURL, name: side.name, size: logo, portrait: side.isAthlete)
            if let rank = side.rank { Text("\(rank)").font(.studio(Studio.microSize, .medium)).foregroundStyle(Color.inkSubtle) }
            if isRow {
                WholeWords(side.name, studio: Studio.bodySize, .medium, isNarrow: true, pair: [game.home.name, game.away.name]).fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading).layoutPriority(1)
            } else { WholeWords(side.name, studio: Studio.bodySize, .medium).sportsLines(1).minimumScaleFactor(0.8) }
            Spacer(minLength: 6)
            if game.state != .pre {
                Text(shows ? SportsCricket.short(side.score) : "•").font(.studio(16, .semibold)).monospacedDigit().lineLimit(1)
                    .contentTransition(.numericText()).layoutPriority(1)
            } else if let record = side.record {
                Text(record).font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkSubtle).lineLimit(1).layoutPriority(1)
            }
        }
        .foregroundStyle(loses ? Color.inkMuted : Color.ink)
    }
}

/// One game as a card in a sideways row.
struct SportsMatchCard: View {
    let game: SportsGame
    /// What the last line says; the game's moment, stage or channel when empty.
    var note: String?
    /// The channel it plays on: the card then starts it, and says so.
    var watch: String?
    var width: CGFloat? = 290
    @Environment(\.dynamicTypeSize) private var typeSize

    private var shows: Bool { SportsSettings.shared.shows(game) }
    private var footer: String {
        if let note { return note }
        if let moment = game.moment, shows { return moment }
        return SportsFormat.broadcasts(game, limit: 2) ?? SportsFormat.stage(game) ?? " "
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SportsBeside(spacing: 8, gap: 4) { Text(game.leagueDef?.name ?? "").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).sportsLines(1) } numbers: {
                HStack(spacing: 8) {
                    if SportsFavoritesStore.shared.involvesFollowedTeam(game) {
                        Image(systemName: "star.fill").font(.system(size: 10)).foregroundStyle(Color.inkMuted).accessibilityLabel("Your team")
                    }
                    SportsStatusText(game: game)
                }
            }
            if game.isFieldEvent || game.away.name.isEmpty { field } else {
                room {
                    VStack(spacing: 10) {
                        SportsSideLine(game: game, side: game.home, logo: 26, isRow: typeSize.isAccessibilitySize)
                        SportsSideLine(game: game, side: game.away, logo: 26, isRow: typeSize.isAccessibilitySize)
                    }
                }
            }
            if let watch {
                HStack(spacing: 7) {
                    Image(systemName: "play.fill").font(.system(size: 10))
                    Text(watch).font(.studio(Studio.metaSize, .medium)).sportsLines(1)
                }
                .foregroundStyle(Color.ink)
            } else {
                Text(footer).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).sportsLines(1)
            }
        }
        .padding(14)
        .frame(width: width, alignment: .leading)
        .frame(maxWidth: width == nil ? .infinity : nil, maxHeight: typeSize.isAccessibilitySize && width != nil ? .infinity : nil, alignment: .topLeading)
        .studioGroup()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Two teams and one event with a long name are equally tall, since a row is as tall as its first card.
    private func room(@ViewBuilder _ words: @escaping () -> some View) -> some View {
        StudioRoom(most: [.init(size: Studio.bodySize, weight: .semibold, count: 2), .init(size: Studio.metaSize, count: 1)], spacing: 4, words: words)
    }

    private var field: some View {
        room {
            VStack(alignment: .leading, spacing: 4) {
                Text(game.title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).sportsLines(2).multilineTextAlignment(.leading)
                if let first = game.field.first, shows { Text("1. \(first.name)").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).sportsLines(1) }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
    }
}

/// Match cards side by side, under a section title.
struct SportsMatchRail: View {
    let games: [SportsGame]

    var body: some View {
        ScrollView(.horizontal) {
            SportsRail(alignment: .top, spacing: Studio.cardGap) {
                ForEach(Array(games.enumerated()), id: \.element.uid) { index, game in
                    NavigationLink(value: SportsRoute.game(game)) { SportsMatchCard(game: game) }
                        .buttonStyle(StudioDimStyle())
                        .contextMenu { SportsGameMenu(game: game) }
                        .studioRise(index)
                }
            }
            .padding(.horizontal, Spacing.page)
        }
        .scrollIndicators(.hidden).scrollClipDisabled()
    }
}

/// Where the Sports pages lead.
enum SportsRoute: Hashable {
    case hub, manage, search, choose
    case game(SportsGame)
    case team(SportsTeam)
    case player(id: String, name: String, leagueKey: String)
    case league(String)
    case esports(SportsEsportsMatch)
    case esportsHub
    case esportsTeam(SportsEsportsClub)
    case esportsRanking(SportsEsportsTitle)
    case esportsSchedule(SportsEsportsTitle)
    case esportsEvent(SportsEsportsTournament)
    case esportsPicker(SportsEsportsTitle?)
    case skating
    case playoffs
    case snow
    case schedule, events, liveAlerts
    case fightCard(SportsGame)

    @MainActor @ViewBuilder
    var destination: some View {
        switch self {
        case .hub: SportsView()
        case .manage: SportsManageView()
        case .search: SportsSearchView()
        case .choose: SportsChooseView()
        case .game(let game): SportsMatchView(game: game)
        case .team(let team): SportsTeamView(team: team)
        case .player(let id, let name, let leagueKey): SportsPlayerView(id: id, name: name, leagueKey: leagueKey)
        case .league(let key): SportsLeagueView(leagueKey: key)
        case .esports(let match): SportsEsportsMatchView(match: match)
        case .esportsHub: SportsEsportsHubView()
        case .esportsTeam(let club): SportsEsportsTeamView(club: club)
        case .esportsRanking(let title): SportsEsportsRankingView(title: title)
        case .esportsSchedule(let title): SportsEsportsScheduleView(title: title)
        case .esportsEvent(let event): SportsEsportsEventView(event: event)
        case .skating: SportsSkatingView()
        case .playoffs: SportsPlayoffsView()
        case .snow: SportsSkatingView(sport: .snow)
        case .schedule: SportsScheduleView()
        case .events: SportsEventsView()
        case .liveAlerts: SportsLiveAlertsView()
        case .fightCard(let game): SportsFightCardView(game: game)
        case .esportsPicker(let title): SportsEsportsPickerView(title: title ?? SportsBoardStore.shared.esportsTitles.first ?? .valorant)
        }
    }
}

/// A crest, portrait or league mark, with initials when the feed has no picture.
struct SportsLogo: View {
    let url: URL?
    let name: String
    var size: CGFloat = 28
    var portrait = false

    var body: some View {
        RemoteImage(url: url?.onDark ?? url, contentMode: portrait ? .fill : .fit, maxPoints: size * 1.5, fallback: url) {
            ZStack {
                Circle().fill(Color.raised)
                Text(SportsFormat.monogram(name)).font(.system(size: max(9, size * 0.36), weight: .sportsBold)).foregroundStyle(Color.inkMuted)
            }
        }
        .frame(width: size, height: size)
        .clipShape(portrait ? AnyShape(Circle()) : AnyShape(Rectangle()))
        .accessibilityHidden(true)
    }
}

extension SportsDrawStyle {
    @MainActor static func app(_ game: SportsGame) -> SportsDrawStyle {
        SportsDrawStyle(ink: .ink, muted: .inkMuted, panel: .surface, tint: SportsTint(game))
    }
}

/// A titled card on a Sports page.
struct SportsBlock<Content: View>: View {
    var title: String?
    var note: String? = nil
    var padded = true
    @ViewBuilder var content: () -> Content

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    private var studio: some View {
        VStack(alignment: .leading, spacing: Studio.headerGap) {
            if let title {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.studio(17, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                    if let note { Text(note).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true) }
                }
            }
            VStack(alignment: .leading, spacing: 12) { content() }
                .padding(.vertical, padded ? 14 : 8)
                .padding(.horizontal, padded ? 14 : 0)
                .frame(maxWidth: .infinity, alignment: .leading)
                .studioGroup()
        }
        .padding(.horizontal, Spacing.page)
    }

    private var classic: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let title {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.display(19)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                    if let note { Text(note).font(.sports(12.5)).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(.horizontal, padded ? 0 : 14)
            }
            content()
        }
        .padding(.vertical, 14)
        .padding(.horizontal, padded ? 14 : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
        .sportsCard()
        .padding(.horizontal, Spacing.page)
    }
}

/// "67'" in red while live, a start time before, the result's label after.
struct SportsStatusText: View {
    let game: SportsGame
    var size: CGFloat = 12
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    private var studio: some View {
        HStack(spacing: 7) {
            if !game.isLive || !game.detail.isEmpty {
                Text(SportsFormat.status(game)).font(.studio(max(size, Studio.metaSize), game.isLive ? .medium : .regular)).monospacedDigit()
                    .foregroundStyle(game.isLive ? Color.ink : Color.inkMuted).sportsLines(1).minimumScaleFactor(typeSize.isAccessibilitySize ? 0.6 : 1)
            }
            if game.isLive { SportsLivePill() }
        }
    }

    private var classic: some View {
        HStack(spacing: 4) {
            if game.isLive { Circle().fill(Color.danger).frame(width: size * 0.5, height: size * 0.5) }
            Text(SportsFormat.status(game)).lineLimit(1).minimumScaleFactor(typeSize.isAccessibilitySize ? 0.6 : 1)
        }
        .font(.sports(size, weight: game.isLive ? .sportsBold : .medium)).monospacedDigit()
        .foregroundStyle(game.isLive ? Color.danger : Color.inkMuted)
    }
}

/// One game in a list: both sides, score, and what is going on.
struct SportsGameRow: View {
    let game: SportsGame
    var showsLeague = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private var settings: SportsSettings { .shared }

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    // MARK: Studio

    private var studio: some View {
        VStack(alignment: .leading, spacing: 10) {
            // The largest text leaves no room for a column beside the teams.
            if typeSize.isAccessibilitySize {
                if showsLeague, let league = game.leagueDef?.name { WholeWords(league, studio: Studio.metaSize).fixedSize(horizontal: false, vertical: true).foregroundStyle(Color.inkSubtle) }
                HStack(spacing: 8) { SportsStatusText(game: game); star }
                sides
            } else if showsLeague {
                HStack(spacing: 8) {
                    Text(game.leagueDef?.name ?? "").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).sportsLines(1)
                    Spacer(minLength: 4)
                    star
                    SportsStatusText(game: game)
                }
                sides
            } else {
                let beside = HStack(spacing: 14) {
                    sides
                    status.frame(width: 84, alignment: .trailing)
                }
                if game.isFieldEvent || game.away.name.isEmpty { beside } else {
                    // On a small phone a long name has no room beside the column either.
                    ViewThatFits(in: .horizontal) {
                        beside
                        VStack(alignment: .leading, spacing: 10) { HStack(spacing: 8) { SportsStatusText(game: game); star }; sides }
                    }
                }
            }
            if let moment = game.moment, settings.shows(game) {
                Text(moment).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle).sportsLines(1)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var sides: some View {
        if game.isFieldEvent || game.away.name.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                Text(game.title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).sportsLines(2).multilineTextAlignment(.leading)
                if let first = game.field.first, settings.shows(game) {
                    Text("1. \(first.name)").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).sportsLines(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            SameWordSize {
                VStack(spacing: 10) {
                    SportsSideLine(game: game, side: game.home, isRow: true)
                    SportsSideLine(game: game, side: game.away, isRow: true)
                }
            }
        }
    }

    /// The day and the time on lines of their own, the clock under the pill while live.
    private var status: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if game.isLive {
                SportsLivePill()
                if !game.detail.isEmpty { Text(game.detail).foregroundStyle(Color.inkMuted) }
            } else {
                ForEach(Array(SportsFormat.status(game).components(separatedBy: " · ").enumerated()), id: \.offset) { Text($1) }
                    .foregroundStyle(Color.inkMuted)
            }
            star
        }
        .font(.studio(Studio.metaSize)).monospacedDigit().lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.trailing)
    }

    @ViewBuilder
    private var star: some View {
        if SportsFavoritesStore.shared.involvesFollowedTeam(game) {
            Image(systemName: "star.fill").font(.system(size: 10)).foregroundStyle(Color.inkMuted).accessibilityLabel("Your team")
        }
    }

    // MARK: Classic

    @ViewBuilder
    private var classic: some View {
        if typeSize.isAccessibilitySize { classicRow(under: true) } else if game.isFieldEvent || game.away.name.isEmpty { classicRow(under: false) } else {
            // As in Studio: the status stands over the teams where a long name has no room beside it.
            ViewThatFits(in: .horizontal) { classicRow(under: false); classicRow(under: true) }
        }
    }

    private func classicRow(under: Bool) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                if under {
                    HStack(spacing: 8) { SportsStatusText(game: game); classicStar }
                }
                if showsLeague, let league = game.leagueDef {
                    WholeWords(league.name, sports: 11, .semibold).foregroundStyle(Color.inkSubtle).frame(minWidth: 0, idealWidth: 0, maxWidth: .infinity, alignment: .leading)
                }
                if game.isFieldEvent || game.away.name.isEmpty {
                    Text(game.title).font(.sports(15, weight: .semibold)).foregroundStyle(Color.ink).sportsLines(2)
                    if let first = game.field.first, settings.shows(game) {
                        Text("1. \(first.name)").font(.sports(13)).foregroundStyle(Color.inkMuted)
                    }
                } else {
                    SameWordSize {
                        VStack(alignment: .leading, spacing: 8) {
                            line(game.home, loses: game.state == .post && game.away.winner)
                            line(game.away, loses: game.state == .post && game.home.winner)
                        }
                    }
                }
                // What is going on, or the channels that show it.
                if let moment = game.moment.flatMap({ settings.shows(game) ? $0 : nil }) ?? (game.state == .post ? nil : SportsFormat.broadcasts(game, limit: 2)) {
                    Text(moment).font(.sports(12)).foregroundStyle(Color.inkMuted).sportsLines(1).frame(minWidth: 0, idealWidth: 0, maxWidth: .infinity, alignment: .leading)
                }
            }
            if !under {
                Rectangle().fill(Color.edgeSoft).frame(width: 1)
                VStack(spacing: 5) {
                    if game.isLive { SportsStatusText(game: game) } else {
                        // The day and the time on lines of their own: together they are wider than the column.
                        VStack(spacing: 2) {
                            ForEach(Array(SportsFormat.status(game).components(separatedBy: " · ").enumerated()), id: \.offset) { Text($1).lineLimit(1).minimumScaleFactor(0.8) }
                        }
                        .font(.sports(12, weight: .medium)).monospacedDigit().foregroundStyle(Color.inkMuted)
                    }
                    classicStar
                }
                .frame(width: 86)
            }
        }
        .padding(.vertical, 12).padding(.leading, 14).padding(.trailing, under ? 14 : 8)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var classicStar: some View {
        if SportsFavoritesStore.shared.involvesFollowedTeam(game) {
            Image(systemName: "star.fill").font(.system(size: 10)).foregroundStyle(Color.accent).accessibilityLabel("Your team")
        }
    }

    private func line(_ side: SportsSide, loses: Bool) -> some View {
        HStack(spacing: 10) {
            SportsLogo(url: side.logoURL, name: side.name, size: 24, portrait: side.isAthlete)
            if let rank = side.rank { Text("\(rank)").font(.sports(11, weight: .sportsBold)).foregroundStyle(Color.inkSubtle) }
            WholeWords(side.name, points: SportsType.name(15), isNarrow: true, pair: [game.home.name, game.away.name]) { .system(size: $0, weight: .medium) }.fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading).layoutPriority(1)
            Spacer(minLength: 6)
            if game.state != .pre {
                Text(settings.shows(game) ? SportsCricket.short(side.score) : "•").font(.sports(16, weight: .sportsBold)).monospacedDigit().lineLimit(1).layoutPriority(1)
            } else if let record = side.record {
                Text(record).font(.sports(12)).monospacedDigit().foregroundStyle(Color.inkSubtle).lineLimit(1).layoutPriority(1)
            }
        }
        .foregroundStyle(loses && settings.shows(game) ? Color.inkMuted : Color.ink)
    }
}

/// A card of games under one heading.
struct SportsGameList: View {
    let games: [SportsGame]
    var showsLeague = false

    var body: some View {
        VStack(spacing: 0) {
            // A night of fights is one row that opens the card.
            let rows = SportsFightCards.grouped(games)
            ForEach(rows, id: \.first?.uid) { bouts in
                if bouts.count > 1 {
                    NavigationLink(value: SportsRoute.fightCard(bouts[0])) { SportsFightNightRow(bouts: bouts, showsLeague: showsLeague) }.buttonStyle(.plain)
                } else if let game = bouts.first {
                    NavigationLink(value: SportsRoute.game(game)) { SportsGameRow(game: game, showsLeague: showsLeague) }
                        .buttonStyle(.plain)
                        .contextMenu { SportsGameMenu(game: game) }
                }
                if bouts.first?.uid != rows.last?.first?.uid {
                    if Studio.wins(.sports) { SportsLine().padding(.horizontal, 14) } else { Divider().overlay(Color.edgeSoft).padding(.leading, 14) }
                }
            }
        }
        .sportsCard()
        .padding(.horizontal, Spacing.page)
    }
}

struct SportsGameMenu: View {
    let game: SportsGame

    var body: some View {
        if game.state == .pre, game.start != nil, game.timeSet {
            let on = SportsReminders.shared.isSet(game)
            Menu { SportsReminderChoices(game: game) } label: { Label(on ? "Reminder on" : "Remind me", systemImage: on ? "bell.fill" : "bell") }
        }
        if let group = SportsLeagueCatalog.group(game.group) {
            Button { withAnimation { SportsFavoritesStore.shared.choose(groups: SportsFavoritesStore.shared.groups.subtracting([group.key])) } } label: { Label("Stop showing \(group.name.lowercased())", systemImage: "eye.slash") }
        }
        ForEach([game.home, game.away].compactMap { SportsFavoritesStore.team(from: $0, in: game) }, id: \.uid) { team in
            let on = SportsFavoritesStore.shared.follows(teamID: team.id, leagueKey: team.leagueKey)
            Button { SportsFavoritesStore.shared.toggle(team: team); Haptics.success() } label: {
                Label(on ? "Unfollow \(team.name)" : "Follow \(team.name)", systemImage: on ? "star.slash" : "star")
            }
        }
    }
}

/// Articles, opening on the publisher's site.
struct SportsNewsList: View {
    let articles: [SportsArticle]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: Studio.wins(.sports) ? 16 : 14) {
            ForEach(articles) { article in
                if let url = article.url {
                    Link(destination: url) {
                        HStack(alignment: .top, spacing: 12) {
                            if !article.image.isEmpty {
                                RemoteImage(url: URL(string: article.image), maxPoints: 130) { Color.elevated }
                                    .frame(width: typeSize.isAccessibilitySize ? 76 : 104, height: typeSize.isAccessibilitySize ? 46 : 62)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .overlay { if article.isVideo { Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(.white) } }
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                Text(article.headline).font(.sports(14, weight: .semibold)).foregroundStyle(Color.ink).sportsLines(3).multilineTextAlignment(.leading)
                                if let date = article.published {
                                    Text(date.formatted(.relative(presentation: .named))).font(.sports(12)).foregroundStyle(Color.inkSubtle)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

/// A league table; the rows for `marked` teams stand out.
struct SportsTableView: View {
    let table: SportsStandingsTable
    var marked: Set<String> = []
    /// Only the groups holding a marked team.
    var onlyMarked = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// At the accessibility sizes the numbers stand under the names, and one column fewer.
    private var isTall: Bool { typeSize.isAccessibilitySize }

    private func row(gap: CGFloat = 4, @ViewBuilder _ words: () -> some View, @ViewBuilder numbers: () -> some View) -> some View {
        (isTall ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 0))) {
            HStack(spacing: 0) { words() }
            if !isTall { Spacer(minLength: gap) }
            HStack(spacing: 0) { numbers() }.frame(maxWidth: isTall ? .infinity : nil, alignment: .trailing)
        }
    }

    private var groups: [SportsStandingsGroup] {
        guard onlyMarked else { return table.groups }
        let hit = table.groups.filter { $0.rows.contains { marked.contains($0.teamID) } }
        return hit.isEmpty ? table.groups : hit
    }

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    @ViewBuilder
    private var classic: some View {
        let columns = SportsStandingsParser.compactColumns(table, limit: isTall ? 5 : 6)
        let league = SportsLeagueCatalog.league(tag: table.leagueTag)
        VStack(spacing: 16) {
            ForEach(groups) { group in
                SportsBlock(title: group.name, padded: false) {
                    VStack(spacing: 0) {
                        HStack(spacing: 0) {
                            Spacer()
                            ForEach(columns) { heading($0) }
                        }
                        .font(.sports(11, weight: .semibold)).foregroundStyle(Color.inkSubtle).padding(.horizontal, 12).padding(.bottom, 4)
                        ForEach(group.rows) { row in
                            let isMarked = marked.contains(row.teamID)
                            let content = self.row {
                                Text("\(row.rank)").font(.sports(13, weight: .semibold)).foregroundStyle(Color.inkSubtle).frame(width: 24 * SportsType.growth, alignment: .leading)
                                SportsLogo(url: row.logoURL, name: row.name, size: 20).padding(.trailing, 8)
                                WholeWords(row.shortName, sports: 14, isMarked ? .sportsBold : .medium).foregroundStyle(Color.ink).sportsLines(1)
                            } numbers: {
                                ForEach(columns) { column in
                                    Text(row.display(column.name)).padding(.horizontal, isTall ? 2 : 0).frame(width: width(column)).lineLimit(1).minimumScaleFactor(isTall ? 0.5 : 0.7)
                                        .fontWeight(column.name.lowercased().contains("points") ? .sportsBold : .regular)
                                }
                                .font(.sports(13)).monospacedDigit().foregroundStyle(Color.inkMuted)
                            }
                            .padding(.vertical, isTall ? 6 : 0).padding(.horizontal, 12).frame(minHeight: 40)
                            .background(isMarked ? Color.accentSoft : .clear)
                            .contentShape(Rectangle())
                            if let league, !row.teamID.isEmpty, !SportsLeagueCatalog.fieldGroups.contains(league.group), league.group != "tennis" {
                                NavigationLink(value: SportsRoute.team(SportsTeam(id: row.teamID, leagueKey: league.key, group: league.group, name: row.name, abbr: row.abbr, logo: row.logo))) { content }
                                    .buttonStyle(.plain)
                            } else { content }
                        }
                    }
                }
            }
        }
    }

    // MARK: Studio

    private var studio: some View {
        let columns = SportsStandingsParser.compactColumns(table, limit: isTall ? 5 : 6)
        let league = SportsLeagueCatalog.league(tag: table.leagueTag)
        return VStack(alignment: .leading, spacing: 28) {
            ForEach(groups) { group in
                VStack(alignment: .leading, spacing: 6) {
                    row(gap: 8) {
                        WholeWords(group.name, studio: 17, .semibold).foregroundStyle(Color.ink).sportsLines(2).accessibilityAddTraits(.isHeader)
                    } numbers: {
                        ForEach(columns) { heading($0) }
                            .font(isTall ? .sports(Studio.microSize, weight: .medium) : .studio(Studio.microSize, .medium)).foregroundStyle(Color.inkSubtle)
                    }
                    .padding(.horizontal, 8).padding(.bottom, 2)
                    ForEach(group.rows) { row in
                        studioRow(row, columns: columns, league: league)
                        if row.id != group.rows.last?.id { SportsLine().padding(.horizontal, 8) }
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.page - 8)
    }

    @ViewBuilder
    private func studioRow(_ row: SportsStandingsRow, columns: [SportsStandingsColumn], league: SportsLeague?) -> some View {
        let isMarked = marked.contains(row.teamID)
        let content = self.row {
            Text("\(row.rank)").font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkSubtle).lineLimit(1).minimumScaleFactor(isTall ? 0.6 : 1).frame(width: 26 * SportsType.growth, alignment: .leading)
            SportsLogo(url: row.logoURL, name: row.name, size: 22).padding(.trailing, 10)
            WholeWords(row.shortName, studio: Studio.bodySize, isMarked ? .semibold : .regular).foregroundStyle(Color.ink).sportsLines(1)
        } numbers: {
            ForEach(columns) { column in
                let points = column.name.lowercased().contains("points")
                Text(row.display(column.name)).padding(.horizontal, isTall ? 2 : 0).frame(width: width(column)).lineLimit(1).minimumScaleFactor(isTall ? 0.5 : 0.7)
                    .fontWeight(points ? .semibold : .regular).foregroundStyle(points ? Color.ink : Color.inkMuted)
            }
            .font(.studio(Studio.metaSize)).monospacedDigit()
        }
        .padding(.vertical, isTall ? 8 : 0).padding(.horizontal, 8).frame(minHeight: 46)
        .background(isMarked ? Studio.wash : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .contentShape(Rectangle())
        if let league, !row.teamID.isEmpty, !SportsLeagueCatalog.fieldGroups.contains(league.group), league.group != "tennis" {
            NavigationLink(value: SportsRoute.team(SportsTeam(id: row.teamID, leagueKey: league.key, group: league.group, name: row.name, abbr: row.abbr, logo: row.logo))) { content }
                .buttonStyle(StudioDimStyle())
        } else { content }
    }

    /// One line with air on both sides: "GRID", "LAPS" and "PTS" fill their columns.
    private func heading(_ c: SportsStandingsColumn) -> some View {
        Text(c.abbr).lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, isTall ? 3 : 1).frame(width: width(c))
    }

    private func width(_ c: SportsStandingsColumn) -> CGFloat { c.name == "winPercent" || c.name.lowercased().contains("diff") ? 38 * SportsType.growth : 30 * SportsType.growth }
}
