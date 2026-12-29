import SwiftUI
import Observation

/// The Live TV room: a hero for what is on now, the viewer's own rails, top networks, then a rail per group.
struct LiveRoomView: View {
    @State private var store = IPTVStore.shared
    @State private var guide = IPTVEPGStore.shared
    @State private var model = LiveOnNowModel()
    @State private var clock = LiveClock.shared
    @State private var showsMultiview = false

    @Environment(\.navigate) private var navigate
    @Environment(\.theme) private var theme

    init() {}

    static let railCap = 20

    /// Changes whenever the ranking inputs do: the lineup, the loaded guides, favourites.
    private var lineupKey: String { "\(store.channels.count)|\(store.channels.first?.id ?? "")|\(store.channels.last?.id ?? "")|\(store.activePlaylistID ?? "")" }
    private var rankSignature: String {
        "\(lineupKey)|\(Int(clock.now.timeIntervalSince1970) / 3600)|\(guide.indexes.count)|\(guide.indexes.values.reduce(0) { $0 + $1.programmeCount })|\(store.favorites.count)|\(AppSettings.shared[.liveShowNews])"
    }

    /// News stays out of this page until the viewer asks for it; the guide, search and the group list always have it.
    private var showsNews: Bool { AppSettings.shared[.liveShowNews] }

    private var hasVOD: Bool {
        store.sources.contains { $0.enabled && ($0.xtreamCredentials != nil || !store.vodEntries(of: $0.id).isEmpty) }
    }

    var body: some View {
        Group {
            if !store.hasPlaylists {
                LiveSetupView()
            } else if store.channels.isEmpty {
                VStack(alignment: .leading, spacing: 30) {
                    header.padding(.top, 50)
                    OwnChannelRow()
                    if Studio.on, store.isLoading { studioLoading } else { emptyState }
                    Spacer(minLength: 0)
                }
            } else {
                lineup
            }
        }
        .task { store.start() }
        .task(id: rankSignature) { await model.load(lineup: lineupKey) }
        .onChange(of: clock.now) { _, now in model.tick(now) }
        .liveClockActive()
        .fullScreenCover(isPresented: $showsMultiview) {
            LiveMultiviewView()
                .environment(\.theme, theme)
                .background(Color.black.ignoresSafeArea())
        }
    }

    // MARK: Header

    @ViewBuilder
    private var header: some View {
        if Studio.on {
            VStack(alignment: .leading, spacing: 26) {
                StudioPageHeader(title: "Live TV", subtitle: store.channels.isEmpty ? nil : LiveFormat.count(store.channels.count, "channel")) {
                    if store.sources.count > 1 {
                        Menu { playlistChoices } label: { StudioMenuLabel(title: store.activePlaylist?.name ?? "All playlists") }
                            .buttonStyle(.studio(size: .small))
                    }
                }
                .focusSection()
                HStack(spacing: 14) { entries }
                    .padding(.horizontal, Metrics.gutter)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .focusSection()
            }
        } else {
            HStack(spacing: 16) {
                Text("Live TV").font(.harborTitle).foregroundStyle(theme.ink)
                if store.sources.count > 1 {
                    Menu { playlistChoices } label: {
                        Label(store.activePlaylist?.name ?? "All playlists", systemImage: "chevron.down")
                    }
                    .buttonStyle(HarborButtonStyle(.ghost, compact: true))
                }
                Spacer(minLength: 20)
                entries
            }
            .padding(.horizontal, Metrics.gutter)
            .focusSection()
        }
    }

    @ViewBuilder
    private var playlistChoices: some View {
        Button { store.setActivePlaylist(nil) } label: {
            if store.activePlaylistID == nil { Label("All playlists", systemImage: "checkmark") } else { Text("All playlists") }
        }
        ForEach(store.sources.filter(\.enabled)) { playlist in
            Button { store.setActivePlaylist(playlist.id) } label: {
                if store.activePlaylistID == playlist.id { Label(playlist.name, systemImage: "checkmark") } else { Text(playlist.name) }
            }
        }
    }

    @ViewBuilder
    private var entries: some View {
        if !store.channels.isEmpty {
            entry("Guide", "calendar.day.timeline.left") { navigate(.liveGuide) }
            entry("All channels", "square.grid.3x3") { navigate(.liveChannels()) }
            entry("Multiview", "rectangle.split.2x2") { showsMultiview = true }
        }
        if hasVOD {
            entry("On demand", "film.stack") { navigate(.liveVOD) }
        }
        entry("Recordings", "record.circle") { navigate(.liveRecordings) }
        entry("Sources", "list.bullet.rectangle") { navigate(.liveSources) }
        entry("Radio", "radio") { navigate(.liveRadio) }
    }

    private func entry(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(title, systemImage: symbol) }
            .buttonStyle(HarborButtonStyle(.secondary, compact: true))
    }

    // MARK: States

    private var loadingCaption: String {
        let parsed = store.scope.reduce(0) { total, playlist in
            if case .loading(let channels) = store.state(of: playlist.id) { return total + channels }
            return total
        }
        return parsed > 0 ? "Loading your playlist · \(parsed.formatted()) entries so far" : "Loading your playlist"
    }

    private var studioLoading: some View {
        VStack(alignment: .leading, spacing: Metrics.rowSpacing) {
            Text(loadingCaption).font(.studio(Studio.labelSize)).monospacedDigit().foregroundStyle(theme.inkMuted)
                .padding(.horizontal, Metrics.gutter)
            StudioRowSkeleton(size: LiveChannelCard.standardSize, showsTitles: true)
            StudioRowSkeleton(size: LiveChannelCard.standardSize, showsTitles: true)
        }
    }

    @ViewBuilder
    private var emptyState: some View {
        if store.isLoading {
            LoadingView(caption: loadingCaption)
        } else if let failure = store.error {
            StatusView(symbol: "antenna.radiowaves.left.and.right.slash", title: "The playlist could not be loaded", message: failure,
                       actionTitle: "Try again") { Task { await store.refreshAll() } }
        } else if store.scope.isEmpty {
            StatusView(symbol: "tv.slash", title: "Every playlist is turned off", message: "Turn a playlist back on in Sources to see its channels.",
                       actionTitle: "Open Sources") { navigate(.liveSources) }
        } else if !store.hiddenGroups.isEmpty {
            StatusView(symbol: "eye.slash", title: "Every group is hidden", message: "All channel groups in this playlist are hidden.",
                       actionTitle: "Show all groups") { store.resetGroups() }
        } else {
            StatusView(symbol: "tv.slash", title: "No live channels found",
                       message: "The playlist loaded but has no live channels. Check the address in Sources, or look in On demand.",
                       actionTitle: "Open Sources") { navigate(.liveSources) }
        }
    }

    // MARK: Lineup

    private var lineup: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Metrics.rowSpacing) {
                header.padding(.top, 50)
                LiveRemindersRow()
                OwnChannelRow()
                LiveSuggestionsCard()
                LiveOnNowTop(page: model.page, now: clock.now, channel: own, play: { watch($0) }, onGuide: { navigate(.liveGuide) },
                             details: details, scope: .all)
                if !model.page.soon.isEmpty { LiveStartingSoonRail(page: model.page, now: clock.now, open: details) }
                personalRails
                ForEach(model.page.rows) { row in
                    let channels = row.items.compactMap(own)
                    LiveChannelRail(title: row.kind.title, subtitle: "On now", channels: channels, scope: .list(id: "on-now:\(row.id)", channels: channels))
                }
                ForEach(store.topNetworks.filter { showsNews || !LiveNews.matches(row: $0) }) { row in
                    let channels = row.networks.map(\.channel)
                    CardRow(title: row.title, subtitle: "Top networks", items: row.networks, id: \.id) { network in
                        LiveChannelCard(channel: network.channel, scope: .list(id: "net:\(row.id)", channels: channels), title: network.displayName)
                    }
                }
                groupChips
                if store.countries.count > 1 {
                    countryChips
                }
                if store.selectedCountries.isEmpty {
                    ForEach(store.groups.filter { showsNews || $0.isPinned || !LiveNews.matches($0.name) }) { group in
                        LiveGroupRail(group: group)
                    }
                } else {
                    // Countries picked: the store's rails for those countries replace the per-group rails.
                    ForEach(store.categoryRails.filter { showsNews || !LiveNews.matches($0.title) }) { rail in
                        LiveChannelRail(title: rail.title, subtitle: rail.countryCode.map { IPTVCountry(code: $0).name },
                                        channels: Array(rail.channels.prefix(Self.railCap)),
                                        scope: rail.group.map(LiveChannelScope.group) ?? .list(id: rail.id, channels: rail.channels),
                                        seeAll: rail.group.map { .liveChannels(group: $0) })
                    }
                }
            }
            .padding(.bottom, 100)
        }
    }

    private func own(_ item: OnNow.Playing) -> IPTVChannel? { store.channel(id: item.id) }
    /// Up and down go through all channels from the big one, as they always did.
    private func watch(_ item: OnNow.Playing) { if let channel = own(item) { LivePlaybackCoordinator.play(channel, in: .all) } }
    private func play(_ item: OnNow.Playing, _ list: [OnNow.Playing], _ id: String) {
        if let channel = own(item) { LivePlaybackCoordinator.play(channel, in: .list(id: id, channels: list.compactMap(own))) }
    }
    private func details(_ item: OnNow.Playing) { if let channel = own(item) { navigate(.liveChannel(channel)) } }

    @ViewBuilder
    private var personalRails: some View {
        let favorites = store.favoriteChannels
        if !favorites.isEmpty {
            LiveChannelRail(title: "Favorites", subtitle: LiveFormat.count(favorites.count, "channel"),
                            channels: Array(favorites.prefix(Self.railCap)), scope: .favorites,
                            seeAll: favorites.count > Self.railCap ? .liveChannels(favorites: true) : nil)
        }
        let recent = store.recentChannels(limit: Self.railCap)
        if !recent.isEmpty {
            LiveChannelRail(title: "Recently watched", channels: recent, scope: .recents)
        }
        let most = store.mostWatched(limit: Self.railCap)
        if !most.isEmpty {
            LiveChannelRail(title: "Most watched", channels: most, scope: .mostWatched)
        }
    }

    private var groupChips: some View {
        VStack(alignment: .leading, spacing: 18) {
            RowHeader(title: "Browse by group", subtitle: LiveFormat.count(store.groups.count, "group"))
            ScrollView(.horizontal) {
                LazyHStack(spacing: 14) {
                    Chip(title: "All channels", symbol: "square.grid.3x3") { navigate(.liveChannels()) }
                    Chip(title: "Show, hide and pin", symbol: "slider.horizontal.3") { navigate(.liveGroups) }
                    if !store.favorites.isEmpty {
                        Chip(title: "Favorites", symbol: "star.fill") { navigate(.liveChannels(favorites: true)) }
                    }
                    ForEach(store.groups) { group in
                        Chip(title: "\(group.displayName)  \(group.count.formatted())", symbol: group.isPinned ? "pin.fill" : nil) {
                            navigate(.liveChannels(group: group.name))
                        }
                        .contextMenu { LiveGroupMenu(group: group.name) }
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
            .padding(.vertical, -20)
        }
        .focusSection()
    }

    /// Upstream's country bar: picking countries narrows the rails below to those countries' groups.
    private var countryChips: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 14) {
                Chip(title: "All countries", symbol: "globe", selected: store.selectedCountries.isEmpty) { store.clearCountries() }
                ForEach(store.countries) { country in
                    Chip(title: "\(country.name)  \(country.count.formatted())", selected: store.selectedCountries.contains(country.code)) {
                        store.toggleCountry(country.code)
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .padding(.vertical, -20)
        .focusSection()
    }
}

/// One group's rail. Built only when it scrolls into view; its channels are read then, capped, with "See all".
private struct LiveGroupRail: View {
    let group: IPTVGroup
    @State private var store = IPTVStore.shared

    var body: some View {
        let channels = Array(store.channels(inGroup: group.name).prefix(LiveRoomView.railCap))
        if !channels.isEmpty {
            LiveChannelRail(title: group.displayName,
                            subtitle: group.isPinned ? "Pinned · \(LiveFormat.count(group.count, "channel"))" : LiveFormat.count(group.count, "channel"),
                            channels: channels, scope: .group(group.name),
                            seeAll: group.count > LiveRoomView.railCap ? .liveChannels(group: group.name) : nil)
        }
    }
}

/// Long-press menu of a group chip.
struct LiveGroupMenu: View {
    let group: String

    var body: some View {
        let store = IPTVStore.shared
        let pinned = store.pinnedGroups.contains(group)
        Button {
            store.toggleGroupPinned(group)
        } label: {
            Label(pinned ? "Unpin group" : "Pin group to the top", systemImage: pinned ? "pin.slash" : "pin")
        }
        Button(role: .destructive) {
            store.toggleGroupHidden(group)
        } label: {
            Label("Hide group", systemImage: "eye.slash")
        }
    }
}
