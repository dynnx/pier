import SwiftUI
import Observation

// Discovery Queue (swipe through suggestions) and "Surprise me" (one random well-rated title).

/// Shared helpers: what the user already has, and candidate pools.
@MainActor
enum DiscoverySources {
    /// Ids and normalised names of everything in the library, so the same title under a different id
    /// (tmdb: vs tt) is still recognised.
    static func owned() -> (ids: Set<String>, names: Set<String>) {
        let entries = LibraryStore.shared.entries.values
        return (Set(entries.map(\.id)), Set(entries.map { nameKey($0.name) }.filter { !$0.isEmpty }))
    }

    static func nameKey(_ name: String) -> String { name.lowercased().filter { $0.isLetter || $0.isNumber } }

    /// Trending and recommended titles, interleaved across sources. Throws when none of them could be asked.
    static func candidates(page: Int) async throws -> [MetaItem] {
        if AppSettings.shared.hasTMDB {
            var sources = [TMDBSource(path: "/trending/all/week"),
                           TMDBSource(path: "/movie/popular", type: "movie"),
                           TMDBSource(path: "/tv/popular", type: "tv"),
                           TMDBSource(path: "/movie/top_rated", type: "movie"),
                           TMDBSource(path: "/tv/top_rated", type: "tv")]
            if page == 1 { sources.insert(TMDBSource(path: "/trending/all/day"), at: 0) }
            let found = await HomeTMDB.merged(sources, page: page)
            if !found.isEmpty { return found }
        }
        return try await cinemeta(skip: (page - 1) * 50)
    }

    static func cinemeta(skip: Int) async throws -> [MetaItem] {
        func ask(_ type: String, _ id: String = "top") async -> Result<[MetaItem], any Error> {
            do { return .success(try await AddonStore.shared.cinemetaCatalog(type: type, id: id, skip: skip)) } catch { return .failure(error) }
        }
        async let movies = ask("movie")
        async let series = ask("series")
        async let acclaimed = ask("movie", "imdbRating")
        let answers = await [movies, series, acclaimed], lists = answers.compactMap { try? $0.get() }
        if lists.isEmpty { _ = try answers[0].get() }
        var out: [MetaItem] = [], seen = Set<String>()
        for row in 0..<(lists.map(\.count).max() ?? 0) {
            for l in lists where row < l.count && seen.insert(l[row].id).inserted { out.append(l[row]) }
        }
        return out
    }
}

// MARK: - Surprise me

/// Picks one random well-rated title the user doesn't have and hasn't been shown recently.
@MainActor
enum SurpriseMe {
    private static let recentKey = "surprise.recent"
    private static let recentTTL: TimeInterval = 14 * 86_400
    private static let recentCap = 80
    static let minimumRating = 7.0

    private static func recent() -> [String: Double] {
        let now = Date().timeIntervalSince1970
        let stored = (ProfileSpace.current.defaults.dictionary(forKey: recentKey) as? [String: Double]) ?? [:]
        return stored.filter { now - $0.value < recentTTL }
    }

    private static func remember(_ id: String) {
        var r = recent()
        r[id] = Date().timeIntervalSince1970
        if r.count > recentCap {
            for (key, _) in r.sorted(by: { $0.value < $1.value }).prefix(r.count - recentCap) { r[key] = nil }
        }
        ProfileSpace.current.defaults.set(r, forKey: recentKey)
    }

    static func pick() async -> MetaItem? {
        let owned = DiscoverySources.owned()
        let shown = Set(recent().keys)
        var pool: [MetaItem] = []
        if AppSettings.shared.hasTMDB {
            pool = await HomeTMDB.merged([
                TMDBSource(path: "/trending/all/week"),
                TMDBSource(path: "/trending/all/day"),
                TMDBSource(path: "/movie/top_rated", type: "movie").paged(.random(in: 1...5)),
                TMDBSource(path: "/tv/top_rated", type: "tv").paged(.random(in: 1...5)),
                TMDBSource(path: "/movie/popular", type: "movie").paged(.random(in: 1...4)),
                TMDBSource(path: "/tv/popular", type: "tv").paged(.random(in: 1...4)),
            ])
        }
        if pool.isEmpty { pool = (try? await DiscoverySources.cinemeta(skip: [0, 50, 100].randomElement() ?? 0)) ?? [] }
        let fresh = pool.filter { !owned.ids.contains($0.id) && !owned.names.contains(DiscoverySources.nameKey($0.name)) }
        let unseen = fresh.filter { !shown.contains($0.id) }
        // Prefer well-rated titles; relax step by step rather than come back empty-handed.
        let rated: ([MetaItem]) -> [MetaItem] = { $0.filter { ($0.ratingValue ?? 0) >= minimumRating } }
        let choice = rated(unseen).randomElement() ?? rated(fresh).randomElement()
            ?? unseen.randomElement() ?? fresh.randomElement() ?? pool.randomElement()
        if let choice { remember(choice.id) }
        return choice
    }
}

// MARK: - Queue model

@MainActor
@Observable
final class DiscoveryQueueModel {
    enum Decision { case added, skipped }

    private(set) var cards: [MetaItem] = []
    private(set) var isLoading = false
    private(set) var exhausted = false
    /// Why the next ones couldn't be asked for. That isn't the end: they are asked for again.
    private(set) var failure: String?
    /// `before`: what the library had of the title. `dropped`: the oldest skipped one, when it made room.
    private(set) var history: [(meta: MetaItem, decision: Decision, before: LibraryEntry?, dropped: String?)] = []
    private(set) var addedCount = 0

    @ObservationIgnored private var page = 0
    @ObservationIgnored private var seen = Set<String>()
    @ObservationIgnored private var skipped: [String]
    @ObservationIgnored private let source: (Int) async throws -> [MetaItem]

    private static let skippedKey = "discoveryQueue.skipped"
    private static let skippedCap = 600

    init(source: @escaping (Int) async throws -> [MetaItem] = { try await DiscoverySources.candidates(page: $0) }) {
        self.source = source
        skipped = ProfileSpace.current.defaults.stringArray(forKey: Self.skippedKey) ?? []
    }

    var canUndo: Bool { !history.isEmpty }

    func loadIfNeeded() async {
        guard cards.count < 4, !isLoading, !exhausted else { return }
        isLoading = true
        failure = nil
        defer { isLoading = false }
        // A page can come back fully filtered out. Keep going to the last page: with nothing on screen, nothing asks again.
        while cards.count < 4, !exhausted {
            let batch: [MetaItem]
            do { batch = try await source(page + 1) } catch {
                if !Task.isCancelled { failure = error.plainWords }
                return
            }
            page += 1
            if batch.isEmpty { exhausted = true; break }
            let owned = DiscoverySources.owned()
            let skippedSet = Set(skipped)
            let fresh = batch.filter { m in
                m.posterURL != nil && !owned.ids.contains(m.id) && !skippedSet.contains(m.id)
                    && !owned.names.contains(DiscoverySources.nameKey(m.name)) && seen.insert(m.id).inserted
            }
            cards.append(contentsOf: fresh)
            if page >= 20 { exhausted = true; break }
        }
    }

    /// Resolves the top card. Adding puts it on the watchlist; skipping remembers not to show it again.
    func decide(_ decision: Decision) {
        guard let meta = cards.first else { return }
        cards.removeFirst()
        let before = LibraryStore.shared.entry(LibraryStore.shared.held(meta).id)
        var dropped: String?
        switch decision {
        case .added:
            LibraryStore.shared.addToWatchlist(meta)
            addedCount += 1
        case .skipped:
            skipped.append(meta.id)
            if skipped.count > Self.skippedCap { dropped = skipped.removeFirst() }
            ProfileSpace.current.defaults.set(skipped, forKey: Self.skippedKey)
        }
        history.append((meta, decision, before, dropped))
        if history.count > 30 { history.removeFirst() }
        Task { await loadIfNeeded() }
    }

    func undo() {
        guard let last = history.popLast() else { return }
        switch last.decision {
        case .added:
            LibraryStore.shared.undoAdding(last.meta, before: last.before)
            addedCount = max(addedCount - 1, 0)
        case .skipped:
            skipped.removeAll { $0 == last.meta.id }
            if let dropped = last.dropped { skipped.insert(dropped, at: 0) }
            ProfileSpace.current.defaults.set(skipped, forKey: Self.skippedKey)
        }
        cards.insert(last.meta, at: 0)
    }

    /// Forget every skip and start over.
    func reset() async {
        skipped = []
        ProfileSpace.current.defaults.removeObject(forKey: Self.skippedKey)
        cards = []; seen = []; history = []; page = 0; exhausted = false
        await loadIfNeeded()
    }
}

// MARK: - Queue view

struct DiscoveryQueueView: View {
    @State private var model = DiscoveryQueueModel()
    @State private var drag: CGSize = .zero
    @State private var flyingOut = false
    @State private var opened: MetaItem?
    @ReducedMotion private var reduceMotion

    private let threshold: CGFloat = 110

    var body: some View {
        VStack(spacing: 18) {
            if model.cards.isEmpty {
                if !model.isLoading, let failure = model.failure {
                    EmptyStateView(symbol: "wifi.exclamationmark", title: "Couldn't load suggestions", message: failure,
                                   actionTitle: "Try again") { Task { await model.loadIfNeeded() } }
                } else if model.isLoading || !model.exhausted {
                    Skeleton(radius: Radius.Classic.xxl)
                        .aspectRatio(2.0 / 3.0, contentMode: .fit)
                        .frame(maxWidth: 420)
                        .padding(.horizontal, 28)
                        .frame(maxHeight: .infinity)
                } else {
                    EmptyStateView(symbol: "sparkles.rectangle.stack", title: "You're all caught up",
                                   message: model.addedCount > 0
                                       ? "You added \(model.addedCount) to your watchlist. Start over to see skipped titles again."
                                       : "Nothing new to suggest right now. Start over to see skipped titles again.",
                                   actionTitle: "Start over") { Task { await model.reset() } }
                }
            } else {
                stack
                    .padding(.horizontal, 24)
                    .frame(maxHeight: .infinity)
                if Studio.wins(.discover) {
                    if let top = model.cards.first { studioWords(top) }
                    studioControls
                } else { controls }
            }
        }
        .padding(.top, 8)
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity)
        .harborBackground()
        .navigationTitle("Discovery Queue")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    Haptics.tap()
                    withAnimation(.harbor(0.3)) { model.undo() }
                } label: { Image(systemName: "arrow.uturn.backward") }
                    .disabled(!model.canUndo)
                    .accessibilityLabel("Undo last choice")
            }
        }
        .navigationDestination(item: $opened) { DetailView(meta: $0) }
        .task { await model.loadIfNeeded() }
    }

    private var stack: some View {
        ZStack {
            ForEach(Array(model.cards.prefix(3).enumerated().reversed()), id: \.element.id) { index, meta in
                let isTop = index == 0
                QueueCard(meta: meta, verdict: isTop ? verdict : 0)
                    .scaleEffect(isTop ? 1 : 1 - CGFloat(index) * 0.045)
                    .offset(y: isTop ? 0 : CGFloat(index) * 12)
                    .offset(isTop ? drag : .zero)
                    .rotationEffect(.degrees(isTop && !reduceMotion ? Double(drag.width) / 22 : 0), anchor: .bottom)
                    .allowsHitTesting(isTop && !flyingOut)
                    .accessibilityHidden(!isTop)
                    .onTapGesture { opened = meta }
                    .gesture(isTop ? swipe : nil)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint("Opens details. Swipe right to add to your watchlist, left to skip.")
                    .accessibilityAction(named: "Add to Watchlist") { commit(.added) }
                    .accessibilityAction(named: "Skip") { commit(.skipped) }
            }
        }
        .frame(maxWidth: 440)
        .animation(.harbor(0.3), value: model.cards.first?.id)
    }

    /// -1 (skip) … 1 (add): how far the top card has been dragged towards a decision.
    private var verdict: Double { Double(max(-1, min(1, drag.width / threshold))) }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard !flyingOut else { return }
                drag = CGSize(width: value.translation.width, height: value.translation.height * 0.25)
            }
            .onEnded { value in
                guard !flyingOut else { return }
                let projected = value.predictedEndTranslation.width
                if value.translation.width > threshold || projected > threshold * 2.4 {
                    commit(.added)
                } else if value.translation.width < -threshold || projected < -threshold * 2.4 {
                    commit(.skipped)
                } else {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.75)) { drag = .zero }
                }
            }
    }

    private func commit(_ decision: DiscoveryQueueModel.Decision) {
        guard !flyingOut, !model.cards.isEmpty else { return }
        if decision == .added { Haptics.success() } else { Haptics.tap() }
        guard !reduceMotion else {
            model.decide(decision)
            drag = .zero
            return
        }
        flyingOut = true
        withAnimation(.harbor(0.28)) {
            drag = CGSize(width: decision == .added ? 620 : -620, height: drag.height + 30)
        }
        Task {
            try? await Task.sleep(for: .milliseconds(230))
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) {
                model.decide(decision)
                drag = .zero
            }
            flyingOut = false
        }
    }

    /// What the top poster is, under it: the poster itself stays clean.
    private func studioWords(_ meta: MetaItem) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(meta.name).font(.studio(22, .semibold)).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(0.7)
            HStack(spacing: 10) {
                Text(meta.studioLine)
                if let rating = meta.ratingValue { Label(String(format: "%.1f", rating), systemImage: "star.fill").labelStyle(.titleAndIcon).imageScale(.small) }
            }
            .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).lineLimit(1)
            Text(meta.description?.nilIfEmpty ?? " ").font(.studio(Studio.labelSize)).foregroundStyle(Color.inkSubtle)
                .lineLimit(2, reservesSpace: true).padding(.top, 2)
        }
        .frame(maxWidth: 440, alignment: .leading)
        .padding(.horizontal, 24)
        .id(meta.id).transition(.opacity)
        .animation(.studioBase, value: meta.id)
        .contentShape(Rectangle())
        .onTapGesture { opened = meta }
        .accessibilityHidden(true) // the card says the same
    }

    private var studioControls: some View {
        HStack(spacing: 16) {
            Button { commit(.skipped) } label: { StudioIcon(symbol: "xmark", size: 56) }.accessibilityLabel("Skip")
            Button { if let top = model.cards.first { opened = top } } label: { StudioIcon(symbol: "info", size: 46) }.accessibilityLabel("Details")
            Button { commit(.added) } label: { StudioIcon(symbol: "bookmark.fill", size: 56, isOn: true) }.accessibilityLabel("Add to Watchlist")
        }
        .buttonStyle(.pressScale)
        .disabled(flyingOut)
    }

    private var controls: some View {
        HStack(spacing: 22) {
            roundButton("xmark", label: "Skip", tint: Color.danger) { commit(.skipped) }
            Button {
                if let top = model.cards.first { opened = top }
            } label: {
                Image(systemName: "info")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.ink)
                    .frame(width: 48, height: 48)
                    .background(Color.elevated, in: Circle())
                    .overlay(Circle().strokeBorder(Color.edgeSoft, lineWidth: 1))
            }
            .buttonStyle(.pressScale)
            .accessibilityLabel("Details")
            roundButton("bookmark.fill", label: "Add to Watchlist", tint: Color.accent) { commit(.added) }
        }
        .disabled(flyingOut)
    }

    private func roundButton(_ symbol: String, label: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 64, height: 64)
                .background(Color.elevated, in: Circle())
                .overlay(Circle().strokeBorder(tint.opacity(0.35), lineWidth: 1))
        }
        .buttonStyle(.pressScale)
        .accessibilityLabel(label)
    }
}

/// One suggestion: full-bleed poster with the title block over a scrim.
private struct QueueCard: View {
    let meta: MetaItem
    /// -1 … 1; drives the "Skip" / "Watchlist" stamps.
    var verdict: Double

    var body: some View {
        if Studio.wins(.discover) { studio } else { classic }
    }

    /// The whole poster and nothing else; its words sit under the stack.
    private var studio: some View {
        Color.surface
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .overlay { RemoteImage(url: meta.posterURL, maxPoints: 500) { Color.elevated } }
            .overlay(alignment: .topLeading) { studioStamp("Watchlist", symbol: "bookmark.fill", isOn: true, opacity: verdict) }
            .overlay(alignment: .topTrailing) { studioStamp("Skip", symbol: "xmark", isOn: false, opacity: -verdict) }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([meta.name, meta.year, MediaTypes.singular(meta.type), meta.description?.nilIfEmpty].compactMap { $0 }.joined(separator: ", "))
    }

    private func studioStamp(_ text: String, symbol: String, isOn: Bool, opacity: Double) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).font(.system(size: 12, weight: .semibold))
            Text(text).font(.studio(Studio.bodySize, .semibold))
        }
        .foregroundStyle(isOn ? Color.canvasBase : .white)
        .padding(.horizontal, 14).frame(minHeight: 36)
        .background(isOn ? Color.ink : Studio.onArt, in: Capsule())
        .padding(14)
        .opacity(max(0, min(1, opacity)))
        .accessibilityHidden(true)
    }

    private var classic: some View {
        Color.surface
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .overlay {
                RemoteImage(url: meta.posterURL, maxPoints: 500) {
                    LinearGradient(colors: [.elevated, .surface], startPoint: .top, endPoint: .bottom)
                }
            }
            .overlay {
                LinearGradient(stops: [.init(color: .clear, location: 0.45),
                                       .init(color: .black.opacity(0.7), location: 0.75),
                                       .init(color: .black.opacity(0.94), location: 1)],
                               startPoint: .top, endPoint: .bottom)
            }
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(meta.name)
                        .font(.display(26, weight: .semibold))
                        .foregroundStyle(Color.ink)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    HeroMetaLine(meta: meta)
                    if let overview = meta.description?.nilIfEmpty {
                        Text(overview)
                            .font(.system(size: 13.5))
                            .foregroundStyle(Color.ink.opacity(0.78))
                            .lineLimit(3)
                    }
                }
                .padding(18)
                .onPicture()
            }
            .overlay(alignment: .topLeading) { stamp("Watchlist", symbol: "bookmark.fill", tint: Color.accent, opacity: verdict) }
            .overlay(alignment: .topTrailing) { stamp("Skip", symbol: "xmark", tint: Color.danger, opacity: -verdict) }
            .clipShape(RoundedRectangle(cornerRadius: Radius.Classic.xxl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.Classic.xxl, style: .continuous).strokeBorder(Color.hairline, lineWidth: 1))
            .shadow(color: .black.opacity(0.35), radius: 18, y: 10)
            .contentShape(RoundedRectangle(cornerRadius: Radius.Classic.xxl, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([meta.name, meta.year, MediaTypes.singular(meta.type)].compactMap { $0 }.joined(separator: ", "))
    }

    private func stamp(_ text: String, symbol: String, tint: Color, opacity: Double) -> some View {
        Label(text, systemImage: symbol)
            .font(.system(size: 15, weight: .bold))
            .foregroundStyle(tint)
            .padding(.horizontal, 14)
            .frame(height: 38)
            .background(.black.opacity(0.6), in: Capsule())
            .overlay(Capsule().strokeBorder(tint.opacity(0.7), lineWidth: 1.5))
            .padding(16)
            .opacity(max(0, min(1, opacity)))
            .accessibilityHidden(true)
    }
}

// MARK: - Discover entry points

/// The queue, as one of Discover's small tiles.
struct DiscoveryQueueTile: View {
    var body: some View {
        NavigationLink {
            DiscoveryQueueView()
        } label: {
            if Studio.wins(.discover) { DiscoverTile(title: "Discovery Queue") } else { PlaceLabel(title: "Discovery Queue", symbol: "rectangle.stack") }
        }
        .buttonStyle(.pressScale)
    }
}

/// The random pick, as one of Discover's small tiles.
struct SurpriseMeTile: View {
    @State private var surprising = false
    @State private var surprise: MetaItem?
    @State private var failed = false

    var body: some View {
        Button {
            guard !surprising else { return }
            Haptics.tap()
            surprising = true
            failed = false
            Task {
                let pick = await SurpriseMe.pick()
                surprising = false
                if let pick { Haptics.success(); surprise = pick } else { Haptics.warn(); failed = true }
            }
        } label: {
            tile
                .opacity(surprising ? 0.35 : 1)
                .overlay { if surprising { ProgressView().controlSize(.small).tint(Color.ink) } }
        }
        .buttonStyle(.pressScale)
        .accessibilityHint("Opens a random well-rated title")
        .navigationDestination(item: $surprise) { DetailView(meta: $0) }
    }

    @ViewBuilder private var tile: some View {
        let title = failed ? "None found. Try again" : "Surprise Me"
        if Studio.wins(.discover) { DiscoverTile(title: title) } else { PlaceLabel(title: title, symbol: "dice") }
    }
}
