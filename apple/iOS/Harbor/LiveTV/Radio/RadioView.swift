import SwiftUI

/// Live radio from the open directory: a person's own stations, then the most played ones that fit what is asked for.
struct RadioView: View {
    @Binding var isCollapsed: Bool
    @State private var model = RadioModel(isChild: { KidsGate.isActive })
    @State private var showsAllFavorites = false
    @State private var counts = RadioStore.countsPlays
    @State private var choosing: RadioChoice?
    private var store: RadioStore { .shared }
    static let shownFavorites = 6

    init(isCollapsed: Binding<Bool> = .constant(false), model: RadioModel? = nil) {
        _isCollapsed = isCollapsed
        if let model { _model = State(initialValue: model) }
    }

    var body: some View {
        let favorites = store.favorites, recents = store.recents
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if model.isPlain, !favorites.isEmpty {
                    StudioSectionTitle(title: "Your stations") {
                        if favorites.count > Self.shownFavorites {
                            Button(showsAllFavorites ? "Show less" : "Show all") { withAnimation(.studioBase) { showsAllFavorites.toggle() } }.buttonStyle(.studio(.quiet, size: .small))
                        }
                    }
                    rows(showsAllFavorites ? favorites : Array(favorites.prefix(Self.shownFavorites)), "favorite")
                }
                if model.isPlain, !recents.isEmpty {
                    StudioSectionTitle(title: "Last played") {
                        Button("Clear") { Haptics.tap(); withAnimation(.studioBase) { store.forgetRecents() } }.buttonStyle(.studio(.quiet, size: .small)).accessibilityLabel("Clear last played")
                    }
                    rows(Array(recents.prefix(5)), "recent")
                }
                StudioSectionTitle(model.title).frame(minHeight: 44)
                found
                if !KidsGate.isActive {
                    Toggle(isOn: $counts) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Count my plays").font(.studio(Studio.bodySize)).foregroundStyle(Color.ink)
                            Text("Tells the open directory which station was started, never who you are.").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
                        }
                    }
                    .tint(Color.accent)
                    .padding(.horizontal, Spacing.page).padding(.top, 28)
                    .onChange(of: counts) { _, on in RadioStore.countsPlays = on }
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.immediately)
        .liveHeaderCollapse($isCollapsed)
        .safeAreaInset(edge: .top, spacing: 0) { filters }
        .refreshable {
            model.reload()
            await model.settled()
        }
        .task {
            model.start()
            await model.loadChoices()
        }
        .task { await store.lookUpSaved() }
        .sheet(item: $choosing) { RadioChoicePage(choice: $0, model: model).harborSheetBackground() }
    }

    private var filters: some View {
        VStack(alignment: .leading, spacing: 0) {
            LiveSearchField(text: $model.typed, prompt: "Search stations").padding(.horizontal, Spacing.page).padding(.top, 8)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Button { choosing = .country } label: { StudioMenuLabel(title: model.country.isEmpty ? "Country" : model.countryTitle, isActive: !model.country.isEmpty) }
                        .accessibilityLabel("Country, \(model.countryTitle)")
                    Button { choosing = .language } label: { StudioMenuLabel(title: model.language.isEmpty ? "Language" : model.languageTitle, isActive: !model.language.isEmpty) }
                        .accessibilityLabel("Language, \(model.languageTitle)")
                    ForEach(Station.kinds) { kind in
                        Chip(title: kind.title, isSelected: model.kind == kind.id) { model.kind = model.kind == kind.id ? "" : kind.id }
                    }
                }
                .buttonStyle(.plain)
                .padding(.horizontal, Spacing.page)
            }
            .frame(height: 52)
        }
        .harborBarBackground()
    }

    @ViewBuilder
    private var found: some View {
        if let error = model.error {
            StudioError(title: "No stations right now", message: OfflineMode.shared.isOn ? "Radio needs the internet." : error) { model.reload() }.padding(.vertical, 36)
        } else if model.stations.isEmpty, model.isLoading {
            VStack(spacing: 0) { ForEach(0..<8, id: \.self) { _ in RadioRowSkeleton() } }.accessibilityElement().accessibilityLabel("Loading stations")
        } else if model.stations.isEmpty {
            StudioEmpty(title: "No stations found", message: "Try another word or fewer filters.", actionTitle: model.isPlain ? nil : "Clear search") { model.clear() }.padding(.vertical, 36)
        } else {
            rows(model.stations, "found").opacity(model.isLoading && !model.hasMore ? 0.5 : 1)
            if model.moreFailed { StatusLine(kind: .failure, text: "The list of stations isn't answering.").padding(.horizontal, Spacing.page).padding(.top, 8) }
            if model.hasMore {
                Button { model.loadMore() } label: { if model.isLoading { ProgressView() } else { Text("Show more") } }
                    .buttonStyle(.studio()).disabled(model.isLoading)
                    .frame(maxWidth: .infinity).padding(.top, 10)
            }
        }
    }

    private func rows(_ stations: [Station], _ place: String) -> some View {
        ForEach(stations) { RadioRow(station: $0).id(place + $0.id) }.padding(.horizontal, Spacing.page).padding(.bottom, 2)
    }
}

/// One station: a tap plays or pauses it, the heart keeps it.
struct RadioRow: View {
    let station: Station
    private var player: RadioPlayer { RadioStore.player }

    var body: some View {
        let isCurrent = player.isCurrent(station.id), isKept = RadioStore.shared.book.isFavorite(station.id)
        HStack(spacing: 0) {
            Button { Haptics.tap(); player.toggle(station) } label: {
                StudioRow(title: station.name, detail: isCurrent ? player.error ?? RadioWords.state(player) : RadioWords.detail(station)) {
                    ChannelLogo(url: station.logo.isEmpty ? nil : station.logo, name: station.name, size: 44)
                } trailing: {
                    if isCurrent {
                        Group {
                            if player.phase == .opening { ProgressView() } else {
                                Image(systemName: player.isOn ? "pause.fill" : "play.fill").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.ink)
                            }
                        }
                        .frame(width: 28)
                    }
                }
            }
            .buttonStyle(StudioDimStyle())
            .accessibilityLabel("\(isCurrent && player.isOn ? "Pause" : "Play") \(station.name)")
            .accessibilityValue(isCurrent ? player.error ?? RadioWords.state(player) : RadioWords.detail(station))
            Button { Haptics.tap(); RadioStore.shared.toggleFavorite(station) } label: {
                Image(systemName: isKept ? "heart.fill" : "heart").font(.system(size: 17)).foregroundStyle(isKept ? Color.accent : Color.inkMuted)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(StudioDimStyle())
            .padding(.trailing, -12)
            .accessibilityLabel(isKept ? "Remove \(station.name) from your stations" : "Add \(station.name) to your stations")
        }
    }
}

@MainActor
enum RadioWords {
    static func detail(_ station: Station) -> String {
        let place = station.place(), kinds = station.tags.filter { $0.caseInsensitiveCompare(place) != .orderedSame }.prefix(2).map { $0.prefix(1).uppercased() + $0.dropFirst() }
        return ([place] + kinds).filter { !$0.isEmpty }.joined(separator: " · ")
    }
    static func state(_ player: RadioPlayer) -> String {
        switch player.phase {
        case .opening: "Connecting"
        case .playing: "Live"
        case .paused: "Paused"
        }
    }
}

private struct RadioRowSkeleton: View {
    var body: some View {
        HStack(spacing: 14) {
            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.elevated).frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 8) {
                Capsule().fill(Color.elevated).frame(width: 170, height: 12)
                Capsule().fill(Color.elevated).frame(width: 110, height: 10)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Spacing.page).frame(height: 64)
    }
}

// MARK: - Country and language

enum RadioChoice: String, Identifiable {
    case country, language
    var id: String { rawValue }
}

/// Every country or language the directory has, to search in.
struct RadioChoicePage: View {
    let choice: RadioChoice
    let model: RadioModel
    @State private var find = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let isCountry = choice == .country
        let all = isCountry ? model.countries : model.languages, picked = isCountry ? model.country : model.language
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if find.isEmpty { row("", isCountry ? "All countries" : "All languages", nil, picked.isEmpty) }
                    ForEach(RadioModel.matches(all, find)) { row($0.id, $0.title, $0.count, $0.id == picked) }
                    if all.isEmpty {
                        if model.choicesFailed { StudioError(title: "The list isn't answering", message: "Try again in a moment.") { Task { await model.loadChoices() } }.padding(.top, 40) } else {
                            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                        }
                    } else if RadioModel.matches(all, find).isEmpty { StudioEmpty(title: "Nothing found").padding(.top, 40) }
                }
                .padding(.horizontal, Spacing.page).padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .safeAreaInset(edge: .top, spacing: 0) {
                LiveSearchField(text: $find, prompt: isCountry ? "Search countries" : "Search languages").padding(.horizontal, Spacing.page).padding(.vertical, 8).harborBarBackground()
            }
            .navigationTitle(isCountry ? "Country" : "Language")
            .toolbarTitleDisplayMode(.inline)
            .toolbar { DoneToolbar() }
        }
    }

    private func row(_ id: String, _ title: String, _ count: Int?, _ isPicked: Bool) -> some View {
        Button {
            Haptics.select()
            if choice == .country { model.country = id } else { model.language = id }
            dismiss()
        } label: {
            HStack(spacing: 12) {
                Text(title).font(.studio(Studio.bodySize, isPicked ? .semibold : .regular)).foregroundStyle(Color.ink)
                Spacer(minLength: 8)
                if let count { Text(count.formatted()).font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkSubtle).accessibilityLabel("\(count) stations") }
                Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink).opacity(isPicked ? 1 : 0).accessibilityHidden(true)
            }
            .frame(minHeight: 50).contentShape(Rectangle())
        }
        .buttonStyle(StudioDimStyle())
        .accessibilityAddTraits(isPicked ? .isSelected : [])
    }
}

// MARK: - While it plays

/// The strip above the tab bar.
struct RadioBar: View {
    @State private var isOpen = false
    private var player: RadioPlayer { RadioStore.player }

    var body: some View {
        if let station = player.station {
            HStack(spacing: 10) {
                Button { Haptics.tap(); isOpen = true } label: {
                    HStack(spacing: 10) {
                        ChannelLogo(url: station.logo.isEmpty ? nil : station.logo, name: station.name, size: 32, cornerRadius: 6)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(station.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink)
                            Text(player.error != nil ? "Couldn't play" : RadioWords.state(player)).font(.system(size: 12)).foregroundStyle(Color.inkMuted)
                        }
                        .lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(station.name), radio. Open the player")
                Button { Haptics.tap(); player.toggle() } label: {
                    Image(systemName: player.isOn ? "pause.fill" : "play.fill").font(.system(size: 18, weight: .semibold)).foregroundStyle(Color.ink).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(player.isOn ? "Pause" : "Play")
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
            .sheet(isPresented: $isOpen) { RadioPlayerView().presentationDetents([.medium, .large]).harborSheetBackground() }
        }
    }
}

/// The station that plays, with what can be done about it.
struct RadioPlayerView: View {
    @Environment(\.dismiss) private var dismiss
    private var player: RadioPlayer { RadioStore.player }

    var body: some View {
        if let station = player.station {
            let isKept = RadioStore.shared.book.isFavorite(station.id)
            ScrollView {
                VStack(spacing: 22) {
                    ChannelLogo(url: station.logo.isEmpty ? nil : station.logo, name: station.name, size: 112, cornerRadius: 14)
                    VStack(spacing: 5) {
                        Text(station.name).font(.studio(22, .semibold)).foregroundStyle(Color.ink)
                        Text(RadioWords.detail(station)).font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted)
                        if player.error == nil { Text(RadioWords.state(player)).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle) }
                    }
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    if let error = player.error { StatusLine(kind: .failure, text: error) }
                    HStack(spacing: 28) {
                        side(isKept ? "heart.fill" : "heart", isKept ? "Remove from your stations" : "Add to your stations", isKept ? Color.accent : Color.ink) { RadioStore.shared.toggleFavorite(station) }
                        Button { Haptics.tap(); player.toggle() } label: {
                            ZStack {
                                Circle().fill(Color.ink)
                                if player.phase == .opening { ProgressView().tint(Color.canvasBase) } else {
                                    Image(systemName: player.isOn ? "pause.fill" : "play.fill").font(.system(size: 26, weight: .semibold)).foregroundStyle(Color.canvasBase)
                                }
                            }
                            .frame(width: 68, height: 68)
                        }
                        .buttonStyle(.pressScale)
                        .accessibilityLabel(player.isOn ? "Pause" : player.error == nil ? "Play" : "Try again")
                        side("stop.fill", "Stop", .ink) { player.stop(); dismiss() }
                    }
                    HStack(spacing: 8) {
                        Menu {
                            ForEach([15, 30, 45, 60, 90], id: \.self) { m in Button("\(m) minutes") { player.setSleep(minutes: m) } }
                            if player.sleepsAt != nil { Button("Turn off", role: .destructive) { player.setSleep(minutes: nil) } }
                        } label: { ReadingPillLabel(symbol: "moon.zzz", title: player.sleepsAt.map { "Pauses at \($0.formatted(date: .omitted, time: .shortened))" } ?? "Sleep timer") }
                        AirPlayButton().frame(width: 40, height: 40).background(Color.elevated, in: Circle()).frame(width: 44, height: 44).accessibilityLabel("AirPlay")
                    }
                }
                .padding(.horizontal, 24).padding(.top, 36).padding(.bottom, 24)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        } else { Color.clear.onAppear { dismiss() } }
    }

    private func side(_ symbol: String, _ label: String, _ color: Color, _ action: @escaping () -> Void) -> some View {
        Button { Haptics.tap(); action() } label: { Image(systemName: symbol).font(.system(size: 21, weight: .medium)).foregroundStyle(color).frame(width: 52, height: 52).contentShape(Rectangle()) }
            .buttonStyle(.pressScale).accessibilityLabel(label)
    }
}
