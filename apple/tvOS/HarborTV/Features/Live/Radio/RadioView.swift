import SwiftUI

extension Route {
    static var liveRadio: Route { Route(id: "live-radio") { RadioView() } }
}

/// Live radio from the open directory: a person's own stations, then the most played ones that fit what is asked for.
struct RadioView: View {
    @State private var model = RadioModel(isChild: { ParentalGate.isActive })
    @State private var choosing: RadioChoice?
    @Environment(\.theme) private var theme
    private var player: RadioPlayer { RadioShelf.player }
    private let columns = [GridItem(.adaptive(minimum: LiveChannelCard.standardSize.width, maximum: LiveChannelCard.standardSize.width),
                                    spacing: Metrics.cardSpacing, alignment: .top)]

    init(model: RadioModel? = nil) { if let model { _model = State(initialValue: model) } }

    var body: some View {
        let favorites = RadioShelf.favorites, recents = RadioShelf.recents
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 36) {
                header
                kinds
                if model.isPlain, !favorites.isEmpty { CardRow(title: "Your stations", items: favorites, id: \.id) { RadioCard(station: $0) } }
                if model.isPlain, !recents.isEmpty { CardRow(title: "Last played", items: recents, id: \.id) { RadioCard(station: $0, isRecent: true) } }
                VStack(alignment: .leading, spacing: 24) {
                    Text(model.title).font(.harborRowTitle).foregroundStyle(theme.ink).padding(.horizontal, Metrics.gutter).accessibilityAddTraits(.isHeader)
                    found
                }
            }
            .padding(.top, Metrics.pageTop(50))
            .padding(.bottom, 100)
        }
        .task {
            model.start()
            await model.loadChoices()
        }
        .task { await RadioShelf.lookUpSaved() }
        .fullScreenCover(item: $choosing) { RadioChoiceDialog(choice: $0, model: model).environment(\.theme, theme).presentationBackground(.clear) }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 26) {
            HStack(alignment: .center, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Radio").font(.studioTitle(Studio.titleSize)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
                    // Always a line: nothing below may move when a station starts.
                    Text(player.station.map { $0.name + " · " + (player.error ?? RadioWords.state(player)) } ?? "Live stations from all over the world")
                        .font(.studio(Studio.labelSize)).foregroundStyle(player.error == nil ? theme.inkMuted : theme.ink).lineLimit(1)
                }
                Spacer(minLength: 20)
                TextField("Search stations", text: $model.typed).textInputAutocapitalization(.never).autocorrectionDisabled().frame(width: 520)
            }
            .focusSection()
            HStack(spacing: 16) {
                Button { choosing = .country } label: { StudioMenuLabel(title: model.countryTitle) }.accessibilityLabel("Country, \(model.countryTitle)")
                Button { choosing = .language } label: { StudioMenuLabel(title: model.languageTitle) }.accessibilityLabel("Language, \(model.languageTitle)")
                Spacer(minLength: 0)
                if let station = player.station {
                    let isKept = RadioShelf.book.isFavorite(station.id)
                    Button { player.toggle() } label: { Label(player.isOn ? "Pause" : "Play", systemImage: player.isOn ? "pause.fill" : "play.fill") }
                    Button { RadioShelf.toggleFavorite(station) } label: { Label(isKept ? "Remove" : "Add", systemImage: isKept ? "heart.fill" : "heart") }
                        .accessibilityLabel(isKept ? "Remove from your stations" : "Add to your stations")
                    Menu {
                        ForEach([15, 30, 45, 60, 90], id: \.self) { m in Button("\(m) minutes") { player.setSleep(minutes: m) } }
                        if player.sleepsAt != nil { Button("Turn off", role: .destructive) { player.setSleep(minutes: nil) } }
                    } label: { Label(player.sleepsAt.map { "Pauses at " + LiveFormat.time($0) } ?? "Sleep timer", systemImage: "moon.zzz") }
                    Button { player.stop() } label: { Label("Stop", systemImage: "stop.fill") }
                }
            }
            .buttonStyle(HarborButtonStyle(.secondary, compact: true))
            .focusSection()
        }
        .padding(.horizontal, Metrics.gutter)
    }

    private var kinds: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 14) {
                Chip(title: "All", selected: model.kind.isEmpty) { model.kind = "" }
                ForEach(Station.kinds) { kind in Chip(title: kind.title, selected: model.kind == kind.id) { model.kind = kind.id } }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .padding(.vertical, -20)
        .focusSection()
    }

    @ViewBuilder
    private var found: some View {
        if let error = model.error {
            StatusView(symbol: "radio", title: "No stations right now", message: error, actionTitle: "Try again") { model.reload() }
        } else if model.stations.isEmpty, model.isLoading {
            StudioRowSkeleton(size: LiveChannelCard.standardSize, showsTitles: true)
        } else if model.stations.isEmpty {
            StatusView(symbol: "radio", title: "No stations found", message: "Try another word or fewer filters.", actionTitle: model.isPlain ? nil : "Clear search") { model.clear() }
        } else {
            LazyVGrid(columns: columns, alignment: .leading, spacing: 44) {
                ForEach(Array(model.stations.enumerated()), id: \.element.id) { index, station in
                    RadioCard(station: station).onAppear { if index >= model.stations.count - 8, !model.moreFailed { model.loadMore() } }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .focusSection()
            if model.moreFailed { Button("Show more") { model.loadMore() }.buttonStyle(HarborButtonStyle(.secondary, compact: true)).padding(.horizontal, Metrics.gutter) }
        }
    }
}

@MainActor
enum RadioWords {
    static func state(_ player: RadioPlayer) -> String {
        switch player.phase {
        case .opening: "Connecting"
        case .playing: "Live"
        case .paused: "Paused"
        }
    }
    static func detail(_ station: Station) -> String {
        let place = station.place(), kind = station.tags.first { $0.caseInsensitiveCompare(place) != .orderedSame }.map { $0.prefix(1).uppercased() + $0.dropFirst() }
        return [place, kind ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// A press plays or pauses it; a long press keeps it.
private struct RadioCard: View {
    let station: Station
    var isRecent = false
    private static let size = LiveChannelCard.standardSize
    @Environment(\.theme) private var theme
    private var player: RadioPlayer { RadioShelf.player }

    var body: some View {
        let isCurrent = player.isCurrent(station.id), isKept = RadioShelf.book.isFavorite(station.id)
        VStack(alignment: .leading, spacing: 20) {
            Button { player.toggle(station) } label: {
                ZStack {
                    theme.elevated
                    RemoteImage(url: URL(string: station.logo), maxPixel: 420, contentMode: .fit) {
                        Text(station.name).font(.studio(Studio.labelSize, .medium)).foregroundStyle(theme.inkMuted).multilineTextAlignment(.center).lineLimit(3).minimumScaleFactor(0.6)
                    }
                    .padding(30)
                    if isCurrent {
                        ZStack {
                            Color.black.opacity(0.55)
                            if player.phase == .opening { ProgressView() } else {
                                Image(systemName: player.isOn ? "pause.fill" : "play.fill").font(.system(size: 44, weight: .semibold)).foregroundStyle(.white)
                            }
                        }
                    }
                }
                .frame(width: Self.size.width, height: Self.size.height)
            }
            .buttonStyle(CardButtonStyle())
            .accessibilityLabel("\(isCurrent && player.isOn ? "Pause" : "Play") \(station.name)")
            .contextMenu {
                Button(isCurrent && player.isOn ? "Pause" : "Play", systemImage: isCurrent && player.isOn ? "pause" : "play") { player.toggle(station) }
                Button(isKept ? "Remove from your stations" : "Add to your stations", systemImage: isKept ? "heart.slash" : "heart") { RadioShelf.toggleFavorite(station) }
                if isRecent { Button("Clear last played", systemImage: "xmark") { RadioShelf.book.forgetRecents() } }
            }
            StudioCardText(title: station.name, detail: isCurrent ? player.error ?? RadioWords.state(player) : RadioWords.detail(station), width: Self.size.width)
        }
    }
}

private enum RadioChoice: String, Identifiable {
    case country, language
    var id: String { rawValue }
}

/// Every country or language the directory has, to search in.
private struct RadioChoiceDialog: View {
    let choice: RadioChoice
    let model: RadioModel
    @State private var find = ""
    @Environment(\.dismiss) private var dismiss
    @Environment(\.theme) private var theme

    var body: some View {
        let isCountry = choice == .country
        let all = isCountry ? model.countries : model.languages, picked = isCountry ? model.country : model.language, list = RadioModel.matches(all, find)
        StudioDialog(title: isCountry ? "Country" : "Language", width: 860) {
            TextField(isCountry ? "Search countries" : "Search languages", text: $find).textInputAutocapitalization(.never).autocorrectionDisabled()
            ScrollView {
                LazyVStack(spacing: 4) {
                    if find.isEmpty { row("", isCountry ? "All countries" : "All languages", nil, picked.isEmpty) }
                    ForEach(list) { row($0.id, $0.title, $0.count, $0.id == picked) }
                    if all.isEmpty {
                        if model.choicesFailed { Button("Try again") { Task { await model.loadChoices() } }.buttonStyle(.studio()) } else { ProgressView().padding(40) }
                    } else if list.isEmpty { Text("Nothing found.").font(.harborLabel).foregroundStyle(theme.inkMuted).padding(40) }
                }
                .padding(.vertical, 10)
            }
            .frame(height: 600)
            .focusSection()
            Button("Cancel") { dismiss() }.buttonStyle(.studio())
        }
    }

    private func row(_ id: String, _ title: String, _ count: Int?, _ isPicked: Bool) -> some View {
        Button {
            if choice == .country { model.country = id } else { model.language = id }
            dismiss()
        } label: { ListRowLabel(title: title, value: count?.formatted(), checked: isPicked) }
            .buttonStyle(ListRowButtonStyle(selected: isPicked))
    }
}
