import SwiftUI

// Calendar sports: the season for ice skating (figure, speed, short track) and snow sports (alpine, snowboard,
// biathlon), with reminders.

extension SportsSkatingDiscipline {
    var color: Color { SportsRGB(hex: colorHex)?.color ?? .white }
}

/// The whole season, filtered by discipline, with what's on now at the top.
struct SportsSkatingView: View {
    var sport: SportsCalendarSport = .ice
    @State private var discipline: SportsSkatingDiscipline?
    @AppStorage("sports.skating.juniors") private var juniors = false
    @State private var showsEarlier = false
    @State private var results = SportsSkatingResults.shared
    @State private var podiumEvent: SportsSkatingEvent?

    var body: some View {
        let now = Date()
        let all = SportsSkating.events(sport, discipline, juniors: juniors && SportsSkating.hasJuniors(sport))
        let live = all.filter { $0.state(at: now) == .live }
        let coming = all.filter { $0.state(at: now) == .upcoming }
        let over = all.filter { $0.state(at: now) == .over }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Studio.wins(.sports) ? 28 : 20) {
                if Studio.wins(.sports) { StudioPageHeader(title: sport.title, caption: sport.blurb + " Tap the bell to hear on the morning an event starts.").padding(.bottom, -12) } else { header }
                chips
                if !live.isEmpty {
                    section("On now") { ForEach(live) { SportsSkatingRow(event: $0, isLive: true) } }
                }
                if let latest = over.last(where: { !results.podiums(for: $0).isEmpty }), !SportsSettings.shared.hidesScores {
                    section("Latest results") { resultRow(latest) }
                }
                if coming.isEmpty {
                    EmptyStateView(symbol: "snowflake", title: "Season over",
                                   message: "\(sport.nextSeason) It will show up here after an update.")
                        .frame(minHeight: 240)
                } else {
                    ForEach(months(coming), id: \.title) { month in
                        section(month.title) { ForEach(month.events) { SportsSkatingRow(event: $0) } }
                    }
                }
                if !over.isEmpty {
                    Button { withAnimation(.harbor()) { showsEarlier.toggle() } } label: {
                        HStack {
                            Text("Earlier this season (\(over.count))").font(.sports(15, weight: .semibold)).foregroundStyle(Color.ink)
                            Spacer()
                            Image(systemName: "chevron.down").rotationEffect(.degrees(showsEarlier ? 180 : 0)).foregroundStyle(Color.inkSubtle)
                        }
                        .padding(.horizontal, Spacing.page).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if showsEarlier {
                        VStack(spacing: Studio.wins(.sports) ? 8 : 10) { ForEach(over.reversed()) { resultRow($0) } }
                            .padding(.horizontal, Spacing.page)
                    }
                }
                Text(sport.source + " Days are the host city's.")
                    .font(.sports(12)).foregroundStyle(Color.inkSubtle).padding(.horizontal, Spacing.page)
            }
            .padding(.top, 6).padding(.bottom, 40)
        }
        .harborBackground()
        .sportsBarTitle(sport.title)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $podiumEvent) { SportsSkatingPodiumView(event: $0, podiums: results.podiums(for: $0)) }
        .task { if sport == .ice { await results.load() } }
        .refreshable { if sport == .ice { await results.load(force: true) } }
    }

    /// A finished event; with medalists it opens their podiums.
    @ViewBuilder
    private func resultRow(_ event: SportsSkatingEvent) -> some View {
        let podiums = SportsSettings.shared.hidesScores ? [] : results.podiums(for: event)
        if podiums.isEmpty {
            SportsSkatingRow(event: event, isOver: true)
        } else {
            Button { podiumEvent = event } label: { SportsSkatingRow(event: event, isOver: true, winners: podiums) }.buttonStyle(.pressScale)
        }
    }

    private func section<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: SportsGap.heading) {
            Text(title).font(.display(19)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            rows()
        }
        .padding(.horizontal, Spacing.page)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(sport.title).font(.display(28, weight: .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            Text(sport.blurb + " Tap the bell to hear on the morning an event starts.")
                .font(.sports(14.5)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.page)
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Chip(title: "All", isSelected: discipline == nil) { discipline = nil }
                ForEach(sport.disciplines) { d in
                    Chip(title: d.shortName, systemImage: d.symbol, isSelected: discipline == d) { discipline = d }
                }
                if SportsSkating.hasJuniors(sport) {
                    Chip(title: "Juniors", systemImage: juniors ? "checkmark" : "plus", isSelected: juniors) { juniors.toggle() }
                }
            }
            .padding(.horizontal, Spacing.page)
        }
    }

    private func months(_ events: [SportsSkatingEvent]) -> [(title: String, events: [SportsSkatingEvent])] {
        let f = DateFormatter()
        f.setLocalizedDateFormatFromTemplate("MMMM yyyy")
        var out: [(title: String, events: [SportsSkatingEvent])] = []
        for event in events {
            let title = f.string(from: event.startDate())
            if out.last?.title == title { out[out.count - 1].events.append(event) } else { out.append((title, [event])) }
        }
        return out
    }
}

/// One event: the dates in a block, what and where, and a bell.
struct SportsSkatingRow: View {
    let event: SportsSkatingEvent
    var isLive = false
    var isOver = false
    /// Gold medalists, shown under a finished event.
    var winners: [SportsSkatingPodium] = []
    @State private var reminders = SportsReminders.shared
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    /// Date, words and bell side by side; at the accessibility sizes the words get the whole width below the other two.
    @ViewBuilder
    private func parts(_ date: some View, _ words: some View, _ end: some View) -> some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 12) { date; Spacer(minLength: 4); end }
                words
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else { HStack(spacing: 12) { date; words; Spacer(minLength: 4); end } }
    }

    private var studio: some View {
        parts(studioDate, studioWords, studioEnd)
        .padding(12)
        .studioGroup()
        .accessibilityElement(children: .combine)
    }

    private var studioDate: some View {
        VStack(spacing: 1) {
            Text(event.startDate(), format: .dateTime.month(.abbreviated)).font(.studio(Studio.microSize)).foregroundStyle(Color.inkSubtle)
            Text(event.startDate(), format: .dateTime.day()).font(.studio(19, .semibold)).monospacedDigit().foregroundStyle(isOver ? Color.inkMuted : Color.ink)
        }
        .frame(width: 48 * SportsType.growth, height: 52 * SportsType.growth)
        .background(Color.elevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var studioWords: some View {
        VStack(alignment: .leading, spacing: 4) {
            SportsPillAndName {
                if isLive { SportsLivePill(text: "On now") }
            } name: {
                WholeWords(event.name, studio: Studio.bodySize, .semibold, isNarrow: true).foregroundStyle(isOver ? Color.inkMuted : Color.ink).sportsLines(3)
                if event.major, !isOver { Image(systemName: "trophy.fill").font(.system(size: 11)).foregroundStyle(Color.inkSubtle).accessibilityLabel("Major event") }
            }
            WholeWords("\(event.city), \(event.wholeDates)", studio: Studio.metaSize).foregroundStyle(Color.inkMuted).sportsLines(3)
            WholeWords([event.discipline.name, event.junior ? "Juniors" : nil, event.detail].compactMap { $0 }.joined(separator: ", "), studio: Studio.metaSize)
                .foregroundStyle(Color.inkSubtle).sportsLines(2)
            ForEach(winners, id: \.category) { podium in
                if let gold = podium.places.first {
                    WholeWords("\(podium.category): \(gold.name), \(gold.nation)", studio: Studio.metaSize).foregroundStyle(Color.ink).sportsLines(3)
                }
            }
        }
    }

    @ViewBuilder
    private var studioEnd: some View {
        if !winners.isEmpty {
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.inkSubtle)
        } else if event.state() == .upcoming {
            let on = reminders.isSet(event)
            Button { Task { await reminders.toggle(event) } } label: {
                Image(systemName: on ? "bell.fill" : "bell").font(.system(size: 16, weight: .medium))
                    .foregroundStyle(on ? Color.ink : Color.inkMuted).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(on ? "Reminder set for \(event.name)" : "Remind me when \(event.name) starts")
        }
    }

    private var classic: some View {
        parts(classicDate, classicWords, classicEnd)
        .padding(10)
        .sportsCard(fill: isLive ? Color.elevated : Color.surface)
        .opacity(isOver && winners.isEmpty ? 0.75 : 1)
        .accessibilityElement(children: .combine)
    }

    private var classicDate: some View {
        VStack(spacing: 0) {
            Text(event.startDate(), format: .dateTime.month(.abbreviated)).font(.sports(11, weight: .sportsBold)).textCase(.uppercase)
            Text(event.startDate(), format: .dateTime.day()).font(.sports(22, weight: .semibold, design: .sportsRounded))
        }
        .foregroundStyle(isOver ? Color.inkSubtle : event.discipline.color)
        .frame(width: 52 * SportsType.growth, height: 56 * SportsType.growth)
        .background(event.discipline.color.opacity(isOver ? 0.06 : 0.14), in: RoundedRectangle(cornerRadius: Radius.Classic.md, style: .continuous))
    }

    private var classicWords: some View {
        VStack(alignment: .leading, spacing: 3) {
            SportsPillAndName {
                if isLive {
                    Text("ON NOW").font(.sports(10, weight: .sportsHeavy)).foregroundStyle(.white)
                        .padding(.horizontal, 6).padding(.vertical, 2).background(Color.danger, in: Capsule())
                }
            } name: {
                WholeWords(event.name, sports: 15.5, .semibold, isNarrow: true).foregroundStyle(isOver ? Color.inkMuted : Color.ink).sportsLines(3)
                if event.major, !isOver { Image(systemName: "trophy.fill").font(.system(size: 11)).foregroundStyle(Color.accent) }
            }
            WholeWords("\(event.flag) \(event.city) · \(event.wholeDates)", sports: 13).foregroundStyle(Color.inkMuted).sportsLines(3)
            Label { WholeWords([event.discipline.name, event.junior ? "Juniors" : nil, event.detail].compactMap { $0 }.joined(separator: " · "), sports: 12) } icon: { Image(systemName: event.discipline.symbol) }
                .font(.sports(12)).foregroundStyle(Color.inkSubtle).sportsLines(2)
            ForEach(winners, id: \.category) { podium in
                if let gold = podium.places.first {
                    WholeWords("🥇 \(podium.category): \(gold.name) · \(gold.nation)", sports: 12.5).foregroundStyle(Color.ink).sportsLines(3)
                }
            }
        }
    }

    @ViewBuilder
    private var classicEnd: some View {
        if !winners.isEmpty {
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.inkSubtle)
        } else if event.state() == .upcoming {
            let on = reminders.isSet(event)
            Button { Task { await reminders.toggle(event) } } label: {
                Image(systemName: on ? "bell.fill" : "bell").font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(on ? Color.accent : Color.inkMuted).frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(on ? "Reminder set for \(event.name)" : "Remind me when \(event.name) starts")
        }
    }
}

extension SportsCalendarSport {
    var route: SportsRoute { self == .ice ? .skating : .snow }
}

/// On the Sports page: what's on now or next, and the way to the calendar.
struct SportsSkatingCard: View {
    var sport: SportsCalendarSport = .ice

    var body: some View {
        if Studio.wins(.sports) { studio } else { classic }
    }

    private var studio: some View {
        let now = Date(), spot = SportsSkating.spotlight(sport, at: now)
        return VStack(alignment: .leading, spacing: Studio.headerGap) {
            SportsSectionTitle(title: sport.title, note: spot.isEmpty ? nil : spot[0].state(at: now) == .live ? "On now" : countdown(spot[0], now).replacingOccurrences(of: " · in", with: " in"), route: sport.route)
            if spot.isEmpty {
                Text("The season is over. \(sport.nextSeason)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).padding(.horizontal, Spacing.page)
            } else {
                NavigationLink(value: sport.route) {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(spot) { event in
                            SportsBeside(spacing: 12, gap: 4) { HStack(spacing: 12) {
                                Image(systemName: event.discipline.symbol).font(.system(size: 16, weight: .medium)).foregroundStyle(Color.inkMuted).frame(width: 24)
                                VStack(alignment: .leading, spacing: 2) {
                                    WholeWords(event.fullName, studio: Studio.bodySize, .semibold).foregroundStyle(Color.ink).sportsLines(2).fixedSize(horizontal: false, vertical: true)
                                    WholeWords("\(event.city), \(event.wholeDates)", studio: Studio.metaSize).foregroundStyle(Color.inkMuted).sportsLines(3)
                                }
                                .multilineTextAlignment(.leading)
                            } } numbers: { if event.state(at: now) == .live { SportsLivePill(text: "On now") } }
                        }
                    }
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading).studioGroup()
                }
                .buttonStyle(.pressScale).padding(.horizontal, Spacing.page)
            }
        }
    }

    @ViewBuilder
    private var classic: some View {
        let now = Date(), spot = SportsSkating.spotlight(sport, at: now)
        NavigationLink(value: sport.route) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label(sport.title, systemImage: sport.symbol).font(.sports(13, weight: .semibold)).foregroundStyle(Color.accent)
                    Spacer()
                    Text("Calendar").font(.sports(13, weight: .semibold)).foregroundStyle(Color.inkMuted)
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.inkSubtle)
                }
                if spot.isEmpty {
                    Text("The season is over. \(sport.nextSeason)").font(.sports(15)).foregroundStyle(Color.inkMuted)
                } else {
                    let live = spot.first?.state(at: now) == .live
                    Text(live ? "On now" : countdown(spot[0], now)).font(.sports(12.5, weight: .semibold)).foregroundStyle(live ? Color.danger : Color.inkMuted)
                    ForEach(spot) { event in
                        HStack(spacing: 10) {
                            Image(systemName: event.discipline.symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(event.discipline.color).frame(width: 24)
                            VStack(alignment: .leading, spacing: 1) {
                                WholeWords(event.fullName, points: Font.displayPoints(18)) { .displayExactly($0) }.foregroundStyle(Color.ink).sportsLines(2).fixedSize(horizontal: false, vertical: true)
                                WholeWords("\(event.flag) \(event.city) · \(event.wholeDates)", sports: 13).foregroundStyle(Color.inkMuted).sportsLines(3)
                            }
                        }
                    }
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .sportsCard()
        }
        .buttonStyle(.pressScale)
        .padding(.horizontal, Spacing.page)
    }

    private func countdown(_ event: SportsSkatingEvent, _ now: Date) -> String {
        let days = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: now), to: event.startDate()).day ?? 0
        return days <= 1 ? "Starts tomorrow" : "Next up · in \(days) days"
    }
}

/// For anyone who picked their sports before this one was here: asks once, adds nothing on its own.
struct SportsSkatingOffer: View {
    var sport: SportsCalendarSport = .ice
    @State private var favorites = SportsFavoritesStore.shared

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: sport.symbol).font(.system(size: Studio.wins(.sports) ? 18 : 22)).foregroundStyle(Studio.wins(.sports) ? Color.inkMuted : Color.accent).frame(width: Studio.wins(.sports) ? 24 : 36, height: Studio.wins(.sports) ? 22 : 36)
                .background(Studio.wins(.sports) ? Color.clear : Color.accentSoft, in: Circle())
            VStack(alignment: .leading, spacing: 8) {
                Text("New: \(sport.title.lowercased())").font(.sports(15.5, weight: .semibold)).foregroundStyle(Color.ink)
                Text(sport.blurb + " Every event of the season, with reminders.")
                    .font(.sports(13.5)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
                if Studio.wins(.sports) {
                    ButtonRow(keepsWords: true, alignment: .leading) {
                        Button("Add it") { Haptics.success(); withAnimation(.studioBase) { favorites.setWatches(sport, true) } }.buttonStyle(.studio(.secondary))
                        Button("No thanks") { withAnimation(.studioBase) { favorites.setWatches(sport, false) } }.buttonStyle(.studio(.quiet))
                    }
                } else { HStack(spacing: 10) {
                    Button("Add it") { Haptics.success(); withAnimation(.harbor()) { favorites.setWatches(sport, true) } }
                        .font(.sports(14, weight: .semibold)).foregroundStyle(Color.onAccent)
                        .padding(.horizontal, 16).frame(minHeight: 36).background(Color.accent, in: Capsule())
                    Button("No thanks") { withAnimation(.harbor()) { favorites.setWatches(sport, false) } }
                        .font(.sports(14, weight: .semibold)).foregroundStyle(Color.inkMuted).frame(minHeight: 36)
                } }
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .sportsCard()
        .padding(.horizontal, Spacing.page)
    }
}

/// "On now" before a name; above it at the accessibility sizes and where the name's longest word has no room beside it.
private struct SportsPillAndName<Pill: View, Name: View>: View {
    @ViewBuilder let pill: () -> Pill
    @ViewBuilder let name: () -> Name
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize { above } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) { pill().fixedSize(); name() }
                above
            }
        }
    }

    private var above: some View {
        VStack(alignment: .leading, spacing: 4) { pill().fixedSize(); HStack(spacing: 6) { name() } }
    }
}
