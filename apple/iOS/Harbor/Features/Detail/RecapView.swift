import SwiftUI

extension LibraryStore {
    /// When something of this show was last watched or ticked, on any of this person's devices.
    func lastSeen(metaId: String, watched: [String]) -> Date? {
        let entry = entry(metaId)
        var times = [entry?.lastWatched, entry?.markedAt].compactMap { $0 }
        if let place = entry?.progress, !place.upNext { times.append(place.updatedAt) }
        times += (entry?.positions.values).map { $0.map(\.updatedAt) } ?? []
        times += (entry?.finishedAt?.values).map(Array.init) ?? []
        times += watched.compactMap(ticks.tickedAt)
        return times.max()
    }
}

@MainActor
extension RecapOffer {
    /// `videos` in the order of the show. `going`: the episode that is next, or in the player the one that plays.
    static func of(metaId: String, videos: [Video], going: String?, isPlaying: Bool, texts: [String?] = [], art: [String?] = []) async -> RecapOffer? {
        guard AppSettings.shared.recapOffers else { return nil }
        let library = LibraryStore.shared
        let rows = videos.map { Recap.Episode(season: $0.season ?? 1, episode: $0.episode ?? 0, name: $0.title, overview: $0.overview, still: $0.thumbnail,
                                              isWatched: library.isWatched(metaId: metaId, videoId: $0.id)) }
        let seen = zip(videos, rows).filter(\.1.isWatched).map(\.0.id)
        guard !seen.isEmpty else { return nil }
        return await make(rows, last: library.lastSeen(metaId: metaId, watched: seen), away: isPlaying ? Recap.playerBreak : Recap.pageBreak,
                          going: going.flatMap { id in videos.firstIndex { $0.id == id } }, isStrict: isPlaying, showTexts: texts, showArt: art)
    }
}

/// On a show's page, above the episodes: one quiet line, only after a long time away.
struct RecapLine: View {
    let meta: MetaItem
    let going: Video?
    @State private var offer: RecapOffer?
    @State private var isOpen = false

    private struct Key: Equatable { var id: String, going: String?, count: Int, seen: Int, isOn: Bool }

    var body: some View {
        let library = LibraryStore.shared
        let key = Key(id: meta.id, going: going?.id, count: meta.videos?.count ?? 0, seen: library.entry(meta.id)?.watched.count ?? 0, isOn: AppSettings.shared.recapOffers)
        VStack(spacing: 0) {
            if let offer {
                Button { Haptics.select(); isOpen = true } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("Catch me up").font(.studio(17, .semibold)).foregroundStyle(Color.ink)
                        Text(offer.note).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle())
                .accessibilityIdentifier("recap-line")
                .sheet(isPresented: $isOpen) { RecapSheet(name: meta.name, recap: offer.recap) }
            }
        }
        .task(id: key) {
            let found = await RecapOffer.of(metaId: meta.id, videos: meta.orderedEpisodes, going: going?.id, isPlaying: false,
                                            texts: [meta.description], art: [meta.background, meta.poster])
            if !Task.isCancelled { offer = found }
        }
    }
}

/// What this person has seen, in the words of the episodes themselves.
struct RecapSheet: View {
    let name: String
    let recap: Recap
    /// In the player: goes on with the episode.
    var goOn: (() -> Void)?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    Text("What you have seen, up to \(recap.upTo.label)").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted)
                    ForEach(recap.parts) { part($0) }
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(Spacing.page)
                .frame(maxWidth: .infinity)
            }
            .harborBackground()
            .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .safeAreaInset(edge: .bottom) {
                if let goOn {
                    Button("Keep watching") { goOn(); dismiss() }.buttonStyle(.studio(.primary)).padding(.vertical, 10)
                }
            }
        }
        .presentationDetents([.large])
    }

    private func part(_ part: Recap.Part) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                if let still = part.still.flatMap(URL.init(string:)) {
                    Color.elevated.frame(width: 120, height: 68)
                        .overlay { RemoteImage(url: still, maxPoints: 240) }
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    if let title = part.title { Text(title).font(.studio(16, .semibold)).foregroundStyle(Color.ink).lineLimit(2) }
                    Text(part.place.label).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
                }
            }
            Text(part.text).font(.studio(16)).lineSpacing(4).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Going on with a show after a long break: one small card while the episode starts, which goes by itself.
struct PlayerRecapCard: View {
    let vm: PlayerViewModel
    @State private var offer: RecapOffer?
    @State private var isShown = false
    @State private var opened: RecapOffer?
    @State private var wasPlaying = false

    /// Shows that were asked about since Pier opened.
    private static var asked = Set<String>()
    private static let time: Duration = .seconds(25)

    private var isBlocked: Bool {
        vm.isLive || vm.isLocked || vm.pipActive || vm.upNext != nil || vm.debridPause != nil || KidsGate.isActive || TogetherStore.shared.isInRoom
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if isShown, let offer, !isBlocked, vm.phase == .playing {
                RecapCard(offer: offer, open: {
                    wasPlaying = !vm.isPaused
                    vm.pause()
                    (opened, isShown) = (offer, false)
                }, dismiss: { isShown = false })
                .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: isShown)
        // Worked out before the episode writes its own place.
        .task(id: vm.request.id) {
            (offer, isShown) = (nil, false)
            guard vm.request.own == nil, let media = vm.request.media, media.season ?? 0 >= 1, !isBlocked, !Self.asked.contains(media.metaId) else { return }
            let found = await RecapOffer.of(metaId: media.metaId, videos: vm.request.episodes.compactMap(\.video), going: media.videoId, isPlaying: true, art: [media.background, media.poster])
            if !Task.isCancelled { offer = found }
        }
        .task(id: offer != nil && vm.phase == .playing && !isBlocked) {
            guard offer != nil, vm.phase == .playing, !isBlocked, let id = vm.request.media?.metaId, Self.asked.insert(id).inserted else { return }
            isShown = true
        }
        .task(id: isShown) {
            guard isShown else { return }
            try? await Task.sleep(for: Self.time)
            if !Task.isCancelled { isShown = false }
        }
        .onChange(of: isBlocked) { if isBlocked { (isShown, opened) = (false, nil) } }
        .sheet(isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } }), onDismiss: { if wasPlaying { vm.play() } }) {
            if let opened { RecapSheet(name: vm.request.media?.name ?? "", recap: opened.recap, goOn: { wasPlaying = true }) }
        }
    }
}

/// "Last watched 4 months ago, S1 E6" with its button.
struct RecapCard: View {
    let offer: RecapOffer
    let open: () -> Void
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
                ViewThatFits(in: .horizontal) {
                    Text("Last watched \(Recap.ago(offer.last))")
                    Text(Recap.ago(offer.last))
                }
                .font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
                Text(offer.recap.upTo.label).font(.studio(Studio.metaSize, .medium)).foregroundStyle(Color.ink)
            }
            .lineLimit(1).minimumScaleFactor(0.8)
            Button(action: open) {
                Text("Catch me up").font(.studio(15, .semibold)).foregroundStyle(Color.canvasBase).lineLimit(1).fixedSize()
                    .padding(.horizontal, 16).frame(minHeight: 44).background(Color.ink, in: Capsule())
            }
            .buttonStyle(.pressScale)
            .padding(.leading, 10)
            .accessibilityIdentifier("recap-card")
            Button(action: dismiss) {
                Image(systemName: "xmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.inkMuted).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Not now")
        }
        .padding(.leading, 16).padding(.vertical, 6)
        .playerGlass(in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
    }
}
