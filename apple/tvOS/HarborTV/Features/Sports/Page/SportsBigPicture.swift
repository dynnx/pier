import SwiftUI

/// The top of the page: one game or event, as large as the screen allows.
struct SportsBigPicture: View {
    let item: SportsPageItem
    /// "At" and "in 2 hours" follow this.
    var now = Date()
    /// The running order, the programme or what comes after it, beside the picture.
    var aside: SportsToday.Aside?
    let open: () -> Void
    static let height: CGFloat = 520
    private let radius: CGFloat = 20
    @FocusState.Binding var isOnButton: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 0) {
            ZStack {
                if case .game(let game) = item, let pair { duel(game, pair) } else { single }
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity).frame(height: Self.height).clipped()
            if let aside { SportsAsidePanel(aside: aside).frame(width: 540, height: Self.height, alignment: .topLeading) }
        }
        .background(theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .modifier(LendsLivingColor(url: LivingColor.url(for: item, pair: pair.map { ($0.away.hex, $0.home.hex) })))
        .focusSection()
    }

    private var pair: (home: SportsTeamPaint, away: SportsTeamPaint)? {
        guard case .game(let game) = item, !game.isNamedEvent, !game.away.name.isEmpty else { return nil }
        return SportsTeamPaint.pair(home: game.home, away: game.away)
    }

    private func button(_ title: String) -> some View {
        Button(title, action: open).buttonStyle(.studio(.primary, onArt: true)).focused($isOnButton)
    }

    // MARK: Two teams

    private func duel(_ game: SportsGame, _ pair: (home: SportsTeamPaint, away: SportsTeamPaint)) -> some View {
        ZStack {
            SportsDuelScene(game: game, away: pair.away.photoTone, home: pair.home.photoTone, width: 1760)
            HStack(alignment: .top, spacing: 40) {
                side(game, game.away, leading: true)
                side(game, game.home, leading: false)
            }
            .padding(.horizontal, 56).padding(.top, 44)
            .frame(maxHeight: .infinity, alignment: .top)
            HStack(spacing: 22) {
                button("Open game")
                Spacer(minLength: 20)
                if game.isLive { SportsLiveText(game: game, size: 30, color: .white, dot: .white) }
                else { Text(Self.when(game, now)).font(.studio(30, .semibold)).monospacedDigit().lineLimit(1) }
                Text(game.whereText).font(.studio(26, .medium)).lineLimit(1)
            }
            .padding(.horizontal, 56).padding(.bottom, 40)
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
    }

    private func side(_ game: SportsGame, _ side: SportsSide, leading: Bool) -> some View {
        let shown = game.hasScore, text = game.scoreText(side)
        return VStack(alignment: leading ? .leading : .trailing, spacing: 0) {
            HStack(spacing: 24) {
                if shown, leading { SportsMark(side: side, size: 92) }
                VStack(alignment: leading ? .leading : .trailing, spacing: 6) {
                    Text(side.name).font(.studio(60, .bold)).tracking(-1.6).lineLimit(2).minimumScaleFactor(0.5)
                        .multilineTextAlignment(leading ? .leading : .trailing)
                    if let record = side.record { Text(record).font(.studio(26, .medium)) }
                }
                if shown, !leading { SportsMark(side: side, size: 92) }
            }
            .frame(height: 130, alignment: .top)
            if shown {
                Text(text).font(.studio(SportsPage.scoreSize(text, 200, 120, 76), .bold)).tracking(text.count > 3 ? -4 : -12).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.4).frame(height: 200)
                    .accessibilityLabel(SportsSettings.shared.shows(game) ? text : "Score hidden")
            } else {
                SportsMark(side: side, size: 180).padding(.top, 16)
            }
        }
        .frame(maxWidth: .infinity, alignment: leading ? .leading : .trailing)
    }

    /// "12:25 PM, in 2 hours" today, the day and time otherwise.
    static func when(_ game: SportsGame, _ now: Date) -> String {
        guard game.state == .pre, let start = game.start, game.timeSet, start > now, start.timeIntervalSince(now) < 43200 else { return SportsFormat.status(game) }
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: "en_US")
        return "\(start.formatted(date: .omitted, time: .shortened)) · \(f.localizedString(for: start, relativeTo: now))"
    }

    // MARK: One event

    private var single: some View {
        let days = SportsPage.days(item)
        return ZStack(alignment: .bottom) {
            SportsScene(item: item, width: 1760)
            LinearGradient(stops: [.init(color: Color(red: 0.02, green: 0.04, blue: 0.06).opacity(0.88), location: 0), .init(color: Color(red: 0.02, green: 0.04, blue: 0.06).opacity(0.55), location: 0.38), .init(color: .clear, location: 0.72)],
                           startPoint: .bottom, endPoint: .top)
            HStack(alignment: .bottom, spacing: 40) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 20) {
                        Text(kind).font(.studio(30, .semibold))
                        if case .game(let game) = item, game.isLive { SportsLiveText(game: game, size: 28, color: .white, dot: .white) }
                        else if isOn { Text("On now").font(.studio(28, .semibold)) }
                    }
                    if case .game(let game) = item, !game.isNamedEvent, !game.away.name.isEmpty { sides(game).padding(.vertical, 14) }
                    else { Text(name).font(.studio(84, .bold)).tracking(-2.6).lineLimit(2).minimumScaleFactor(0.45).padding(.top, 4).padding(.bottom, 10) }
                    if !place.isEmpty { Text(place).font(.studio(28, .medium)).lineLimit(1).padding(.bottom, 26) }
                    button(item.isEvent ? "Open event" : "Open game")
                }
                Spacer(minLength: 0)
                if isAhead {
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(days.month).font(.studio(28, .semibold))
                        Text(days.days).font(.studio(days.days.count > 5 ? 112 : 164, .bold)).tracking(-7).monospacedDigit().lineLimit(1).fixedSize().padding(.bottom, -22)
                    }
                    .accessibilityElement(children: .combine)
                } else if let count {
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(count.word).font(.studio(28, .semibold))
                        Text(count.number).font(.studio(164, .bold)).tracking(-7).monospacedDigit().lineLimit(1).fixedSize().padding(.bottom, count.of == nil ? -22 : -14)
                        if let of = count.of { Text(of).font(.studio(28, .semibold)) }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 56).padding(.bottom, 46)
        }
    }

    private func sides(_ game: SportsGame) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach([game.away, game.home], id: \.name) { side in
                HStack(spacing: 22) {
                    SportsMark(side: side, size: 62)
                    Text(side.name).lineLimit(1).minimumScaleFactor(0.5)
                    if game.hasScore { Spacer(minLength: 20); Text(game.scoreText(side)).monospacedDigit() }
                }
                .font(.studio(56, .bold))
            }
        }
        .frame(maxWidth: 1000, alignment: .leading)
    }

    /// The number that matters: the lap of a race, the day of a long event.
    private var count: (word: String, number: String, of: String?)? {
        switch item {
        case .game(let g): return g.lap.map { ("Lap", "\($0)", nil) }
        case .event(let e):
            guard isOn else { return nil }
            let day = SportsToday.day(of: e, now: now)
            return day.days > 1 ? ("Day", "\(day.day)", "of \(day.days)") : nil
        }
    }
    private var kind: String { switch item { case .game(let g): g.leagueDef?.name ?? g.league; case .event(let e): e.discipline.name } }
    private var name: String { switch item { case .game(let g): SportsNick.title(g); case .event(let e): e.name } }
    private var isOn: Bool { if case .event(let e) = item { e.state(at: now) == .live } else { false } }
    private var isAhead: Bool { switch item { case .game(let g): g.state == .pre; case .event(let e): e.state(at: now) == .upcoming } }
    private var place: String {
        switch item {
        case .event(let e): return e.place
        case .game(let g):
            let who = g.isNamedEvent && !g.away.name.isEmpty ? "\(g.home.name) · \(g.away.name)" : nil
            let time = g.state == .pre && g.timeSet ? g.start?.formatted(date: .omitted, time: .shortened) : nil
            return [who, g.context?.venue.nilIfEmpty, time, g.channel].compactMap { $0 }.joined(separator: " · ")
        }
    }
}

/// Names in their order beside the big picture. Only to read: the remote stays on the picture's button.
private struct SportsAsidePanel: View {
    let aside: SportsToday.Aside
    @Environment(\.theme) private var theme

    var body: some View {
        // The lines that fit the height of the picture; a second list keeps its own room.
        let more = aside.second == nil ? 0 : min(aside.more.count, 3), room = aside.second == nil ? 9 : 8 - more
        VStack(alignment: .leading, spacing: 0) {
            head(aside.title)
            ForEach(aside.lines.prefix(room)) { row($0) }
            if let second = aside.second { head(second).padding(.top, 14); ForEach(aside.more.prefix(more)) { row($0) } }
        }
        .padding(.horizontal, 34).padding(.top, 28)
    }

    private func head(_ title: String) -> some View {
        Text(title).font(.studio(22, .semibold)).foregroundStyle(theme.inkMuted).lineLimit(1).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
    }
    private func row(_ line: SportsToday.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            if let place = line.place { Text("\(place)").foregroundStyle(theme.inkMuted).monospacedDigit().frame(width: 34, alignment: .leading) }
            Text(line.name).fontWeight(.semibold).foregroundStyle(theme.ink).lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 8)
            if !line.note.isEmpty { Text(line.note).font(.studio(21)).foregroundStyle(theme.inkMuted).monospacedDigit().lineLimit(1) }
        }
        .font(.studio(25)).frame(height: 46).accessibilityElement(children: .combine)
    }
}
