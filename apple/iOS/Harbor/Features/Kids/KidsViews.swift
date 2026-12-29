import SwiftUI

/// Harbor for a child: the kids page, and search and their library when a grown-up allows them.
struct KidsRootView: View {
    private enum Pane: Hashable { case home, library, search }
    @State private var pane = Pane.home
    @State private var asksForMore = false
    @Environment(\.scenePhase) private var phase
    private var clock: KidsClock { .shared }

    var body: some View {
        let kid = ProfileStore.shared.kid ?? KidSettings()
        Group {
            if kid.canSearch || kid.canOpenLibrary {
                TabView(selection: $pane) {
                    Tab("Kids", systemImage: "teddybear.fill", value: Pane.home) { home }
                    if kid.canOpenLibrary {
                        Tab("My list", systemImage: "bookmark.fill", value: Pane.library) {
                            NavigationStack { KidsLibraryView().harborDestinations() }
                        }
                    }
                    if kid.canSearch {
                        Tab(value: Pane.search, role: .search) { NavigationStack { KidsSearchView().harborDestinations() } }
                    }
                }
            } else {
                home
            }
        }
        .overlay { if clock.isUp { timeIsUp } }
        .animation(.harbor(), value: clock.isUp)
        .modifier(SavedQuestionSheet())
        .task {
            // Also behind another app, for as long as a video keeps this one awake.
            while !Task.isCancelled {
                clock.beat(inFront: UIApplication.shared.applicationState == .active)
                try? await Task.sleep(for: .seconds(clock.isWaiting || clock.isAsking ? 2 : 15))
            }
        }
        .onChange(of: phase) { _, phase in clock.beat(inFront: phase == .active) }
    }

    private var home: some View { NavigationStack { KidsView().harborDestinations() } }

    /// It scrolls only where the words need more than the screen: large text, or the phone on its side.
    private var timeIsUp: some View {
        GeometryReader { room in
            ScrollView {
                timeIsUpWords.frame(maxWidth: .infinity, minHeight: room.size.height)
            }
            .scrollBounceBehavior(.basedOnSize).scrollIndicatorsFlash(onAppear: true)
        }
        .harborPlainBackground()
        .sheet(isPresented: $asksForMore) {
            ProfilePinSheet(title: "30 more minutes", note: ProfileStore.shared.grownUpPinNote(), check: ProfileStore.shared.checkGrownUpPin,
                            wait: ProfileStore.shared.grownUpPinWait) { clock.addTime(minutes: 30) }
        }
    }

    private var timeIsUpWords: some View {
        VStack(spacing: 16) {
            Image(systemName: "moon.stars.fill").font(.system(size: 44)).foregroundStyle(kidsStar).accessibilityHidden(true)
            Text("That's all for today").font(kidsFont(.title)).foregroundStyle(Color.ink)
            Text("Time to do something else. See you tomorrow!").font(.body).foregroundStyle(Color.inkMuted)
            if ProfileStore.shared.hasGrownUpPin {
                Button("More time") { asksForMore = true }.buttonStyle(GlassPillStyle()).padding(.top, 10)
            }
            KidsLeaveButton(style: .text)
        }
        .multilineTextAlignment(.center).padding(.horizontal, 30).padding(.vertical, 20)
    }
}

/// The accent is white in Studio, so the kids page brings its own warm star.
@MainActor private var kidsStar: Color { Studio.on ? Color(red: 0.98, green: 0.79, blue: 0.4) : .accent }

/// Rounded and bold in the classic look, the plain system face in Studio.
@MainActor private func kidsFont(_ style: Font.TextStyle) -> Font {
    Studio.on ? .system(style, weight: .semibold) : .system(style, design: .rounded, weight: .bold)
}

/// The way out of a kids profile: past a grown-up's PIN when there is one.
struct KidsLeaveButton: View {
    enum Look { case avatar, text }
    var style = Look.avatar
    @State private var asking = false
    private var store: ProfileStore { .shared }

    var body: some View {
        Button {
            if store.hasGrownUpPin { asking = true } else { show() }
        } label: {
            switch style {
            case .avatar: ProfileAvatar(avatar: store.active.avatar, color: store.active.color, size: 30)
            case .text: Text("Switch profile").font(.subheadline.weight(.semibold)).foregroundStyle(Color.inkMuted).frame(minHeight: 44)
            }
        }
        .accessibilityLabel("Switch profile")
        .sheet(isPresented: $asking) {
            ProfilePinSheet(title: "Switch profile", note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait) { store.mayLeave = true; show() }
        }
    }

    private func show() { withAnimation(.harbor()) { store.isPicking = true } }
}

/// The kids page: five big picks, worlds to step into, and rows held to the age.
struct KidsView: View {
    @State private var hero: [MetaItem] = []
    @State private var rows: [(rail: KidsRail, metas: [MetaItem])] = []
    @State private var plain: [(title: String, metas: [MetaItem])] = []
    @State private var open: [KidsFranchise] = []
    @State private var isLoading = true
    /// The step picked in the row of ages. For a child it only filters this page, and is forgotten with it.
    @State private var picked: Int?
    @State private var loadedKey = ""
    /// The ids of the started titles that a child may see, nil until they were looked up.
    @State private var startedShown: Set<String>?
    @Environment(\.horizontalSizeClass) private var hSize

    private var started: [ContinueItem] { KidsGate.isActive && AppSettings.shared.showContinueWatching ? Array(ContinueItem.current().prefix(20)) : [] }
    private var age: Int { KidsGate.shownAge(picked: picked) }
    private var key: String { "\(age)|\(AppSettings.shared.hasTMDB)" }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.section) {
                header
                if !hero.isEmpty { picks } else if isLoading {
                    Skeleton(radius: Radius.xxl).frame(height: 200).padding(.horizontal, Spacing.page)
                }
                let going = started.filter { startedShown?.contains($0.meta.id) == true }
                if !going.isEmpty { ContinueWatchingRail(items: going) }
                if OfflineMode.shared.isOn, KidsGate.isActive {
                    KidsSavedView()
                } else if OfflineMode.shared.isOn {
                    NeedsConnectionView(title: "The kids page needs a connection")
                } else if isLoading, rows.isEmpty, plain.isEmpty {
                    RailSkeleton(); RailSkeleton()
                } else if isEmpty, !AppSettings.shared.hasTMDB {
                    EmptyStateView(symbol: "film", title: "Nothing to show yet", message: keyNote)
                } else if isEmpty {
                    EmptyStateView(symbol: "wifi.exclamationmark", title: "Nothing to show yet", message: "Check the connection and try again.",
                                   actionTitle: "Try again") { Task { await load(force: true) } }
                }
                ForEach(Array(visible.enumerated()), id: \.element.rail.id) { i, row in
                    PosterRail(title: row.rail.title, metas: row.metas, destination: TMDBGridRoute(title: row.rail.title, sources: [row.rail.source]))
                    if i == min(1, visible.count - 1) { worlds }
                }
                ForEach(plain, id: \.title) { PosterRail(title: $0.title, metas: $0.metas) }
                if !AppSettings.shared.hasTMDB, OfflineMode.shared.isOn || !isEmpty {
                    Text(keyNote)
                        .font(.footnote).foregroundStyle(Color.inkMuted).padding(.horizontal, Spacing.page)
                }
            }
            .padding(.top, 8).padding(.bottom, 32)
        }
        .harborBackground()
        .navigationTitle("Kids").navigationBarTitleDisplayMode(.inline)
        .toolbar { if KidsGate.isActive { ToolbarItem(placement: .topBarTrailing) { KidsLeaveButton() } } }
        .refreshable { await load(force: true) }
        // On the page itself: a row that is still empty never starts anything (BUG 609).
        .keepsShown(started.map(\.meta), in: $startedShown)
        .task(id: key) { await load() }
        .task(id: key) {
            guard KidsGate.isActive, !OfflineMode.shared.isOn else { return }
            await KidsGate.noteRatings(ofSaved: KidsSavedView.mine.map(\.media.title))
        }
        .task(id: key) { await KidsCatalog.worlds { open = $0 } }
    }

    private var isEmpty: Bool { rows.isEmpty && plain.isEmpty }
    private var keyNote: String {
        KidsGate.isActive ? "A grown-up can add a TMDB key in Settings."
            : "Add a free TMDB key in Settings, Metadata for kids' TV, worlds to explore and movies held to an age rating."
    }

    /// Nothing twice, and no row with a handful of titles.
    private var visible: [(rail: KidsRail, metas: [MetaItem])] {
        var seen = Set(hero.map(\.id))
        return rows.compactMap { row in
            let metas = row.metas.filter { seen.insert($0.id).inserted }
            return metas.count >= 4 ? (rail: row.rail, metas: metas) : nil
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("What should we watch?").font(kidsFont(.largeTitle)).foregroundStyle(Color.ink)
                    .minimumScaleFactor(0.7).lineLimit(2)
                Text(KidsGate.explains(age: age)).font(.subheadline).foregroundStyle(Color.inkMuted)
            }
            .padding(.horizontal, Spacing.page)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topTrailing) {
                ZStack {
                    Image(systemName: "star.fill").font(.system(size: 18)).rotationEffect(.degrees(14)).offset(x: -18, y: Studio.on ? -26 : -6).foregroundStyle(kidsStar.opacity(0.8))
                    Image(systemName: "moon.stars.fill").font(.system(size: 22)).rotationEffect(.degrees(-8)).offset(x: -50, y: 56).foregroundStyle(Color.ink.opacity(0.14))
                }
                .accessibilityHidden(true)
            }
            if KidsGate.agesToPick.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(KidsGate.agesToPick, id: \.self) { a in
                            Chip(title: "\(a)+", isSelected: a == age) { KidsGate.setAge(a); picked = a }
                                .accessibilityLabel("Age \(a) and up")
                        }
                    }
                    .padding(.horizontal, Spacing.page)
                }
            }
        }
    }

    private var picks: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: 14) {
                ForEach(hero) { meta in
                    NavigationLink(value: meta) {
                        Color.surface
                            .overlay { RemoteImage(url: meta.heroBackgroundURL ?? meta.posterURL, maxPoints: 520) }
                            .overlay { LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: .center, endPoint: .bottom) }
                            .overlay(alignment: .bottomLeading) {
                                Text(meta.name).font(kidsFont(.title3)).foregroundStyle(.white)
                                    .lineLimit(2).multilineTextAlignment(.leading).shadow(color: .black.opacity(0.6), radius: 6, y: 2).padding(16)
                            }
                            .aspectRatio(16 / 9, contentMode: .fit)
                            .containerRelativeFrame(.horizontal, count: hSize == .regular ? 2 : 1, span: 1, spacing: 14)
                            .clipShape(RoundedRectangle(cornerRadius: Radius.xxl, style: .continuous))
                    }
                    .buttonStyle(.pressScale)
                    .accessibilityLabel(meta.name)
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(.horizontal, Spacing.page, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
    }

    @ViewBuilder private var worlds: some View {
        if AppSettings.shared.hasTMDB, !open.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeader(title: "Pick a world")
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: Spacing.rail) {
                        ForEach(open) { f in
                            NavigationLink(value: KidsWorldRoute(franchise: f)) { KidsWorldTile(franchise: f) }.buttonStyle(.pressScale)
                        }
                    }
                    .padding(.horizontal, Spacing.page)
                }
                .scrollClipDisabled()
            }
        }
    }

    private func load(force: Bool = false) async {
        guard !OfflineMode.shared.isOn else { isLoading = false; return }
        let wanted = key
        guard force || loadedKey != wanted else { return }
        isLoading = true
        if AppSettings.shared.hasTMDB {
            let rails = KidsCatalog.rails(age: age)
            async let picks = KidsCatalog.hero(age: age)
            let pages = await withTaskGroup(of: (Int, [MetaItem]).self) { group in
                for (i, r) in rails.enumerated() { group.addTask { (i, await HomeTMDB.list(r.source)) } }
                var out: [Int: [MetaItem]] = [:]
                for await (i, m) in group { out[i] = m }
                return out
            }
            let top = await picks
            guard !Task.isCancelled, wanted == key else { return }
            hero = top
            rows = rails.enumerated().compactMap { i, r in (pages[i]?.isEmpty ?? true) ? nil : (rail: r, metas: pages[i]!) }
            plain = []
        } else {
            async let animation = KidsCatalog.cinemeta("Animation")
            async let family = KidsCatalog.cinemeta("Family")
            let (a, f) = await (animation, family)
            guard !Task.isCancelled, wanted == key else { return }
            hero = Array(a.filter { $0.background != nil }.prefix(5))
            rows = []
            plain = [(title: "Animated movies", metas: a), (title: "Family movies", metas: f)].filter { !$0.metas.isEmpty }
        }
        isLoading = false
        if !rows.isEmpty || !plain.isEmpty { loadedKey = wanted }
    }
}

private struct KidsWorldTile: View {
    let franchise: KidsFranchise

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            if Studio.on {
                // One flat, deep colour of the world's own; the symbol carries the bright one.
                let tint = franchise.colors.first.flatMap { RGBA(hex: $0)?.color } ?? .accentColor
                Color.surface.overlay(tint.opacity(0.34))
                Image(systemName: franchise.symbol).font(.system(size: 44, weight: .medium)).foregroundStyle(tint)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(12)
            } else {
                LinearGradient(colors: franchise.colors.map { RGBA(hex: $0)?.color ?? .accentColor }, startPoint: .topLeading, endPoint: .bottomTrailing)
                Image(systemName: franchise.symbol).font(.system(size: 54, weight: .bold)).foregroundStyle(.white.opacity(0.9))
                    .shadow(color: .black.opacity(0.3), radius: 6, y: 4)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(12)
                LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .center, endPoint: .bottom)
            }
            Text(franchise.name).font(kidsFont(.headline)).foregroundStyle(.white)
                .lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.leading).padding(12)
        }
        .frame(width: 176, height: 112)
        .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        .accessibilityElement(children: .ignore).accessibilityLabel(franchise.name).accessibilityAddTraits(.isButton)
    }
}

/// In front of a title's page. A child gets past it when the rating is known and fits their age, or with a grown-up's PIN,
/// which is for one viewing.
struct KidsTitleGate<Content: View>: View {
    let meta: MetaItem
    @ViewBuilder let content: () -> Content
    @State private var answer: KidsGate.Answer?
    /// Open for one viewing only.
    @State private var byPin = false
    @State private var tries = 0
    @State private var asksPin = false
    private var store: ProfileStore { .shared }

    var body: some View {
        page.onChange(of: KidsViewing.shared.ended) { if byPin, !KidsGate.isOpened(meta) { (answer, byPin) = (nil, false) } }
    }
    @ViewBuilder private var page: some View {
        if !KidsGate.isActive || answer == .fits {
            content()
        } else {
            Group {
                switch answer {
                case .failed:
                    EmptyStateView(symbol: "wifi.exclamationmark", title: "Couldn't check this title", message: "Pier looks up the age rating first. Check the connection and try again.",
                                   actionTitle: "Try again") { answer = nil; tries += 1 }
                case .asks where KidsGate.door == .pin:
                    EmptyStateView(symbol: "lock.fill", title: KidsGate.shutTitle, message: KidsGate.why(.asks, hasPin: true), actionTitle: "Enter PIN") { asksPin = true }
                case .asks, .tooOld:
                    EmptyStateView(symbol: "lock.fill", title: KidsGate.shutTitle, message: KidsGate.why(answer ?? .asks, hasPin: false),
                                   actionTitle: "Switch profile") { withAnimation(.harbor()) { store.isPicking = true } }
                default:
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .harborBackground()
            .navigationBarTitleDisplayMode(.inline)
            .task(id: tries) {
                let found = await KidsGate.look(at: meta)
                if !Task.isCancelled { (answer, byPin) = found }
            }
            .sheet(isPresented: $asksPin) {
                ProfilePinSheet(title: meta.name, note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait) {
                    Task { await KidsGate.approve(meta); (answer, byPin) = (.fits, true) }
                }
            }
        }
    }
}

/// In front of a download without a known rating: a child's profile asks for a grown-up's PIN, also without a connection (BUG 712).
@MainActor
@Observable
final class SavedQuestion {
    static let shared = SavedQuestion()
    struct Asked: Identifiable {
        let item: DownloadItem, file: URL, answer: KidsGate.Answer
        let space = ProfileSpace.current
        var id: String { item.id }
    }
    var asked: Asked?
}

private struct SavedQuestionSheet: ViewModifier {
    /// What follows once the sheet is gone: the player can't open above it.
    @State private var next: (() -> Void)?
    private var store: ProfileStore { .shared }

    func body(content: Content) -> some View {
        @Bindable var question = SavedQuestion.shared
        content
            .sheet(item: $question.asked, onDismiss: { next?(); next = nil }) { asked in
                if asked.answer == .asks, KidsGate.door == .pin {
                    ProfilePinSheet(title: asked.item.media.name, note: store.grownUpPinNote(KidsGate.why(.asks, hasPin: true)),
                                    check: store.checkGrownUpPin, wait: store.grownUpPinWait) {
                        guard asked.space == .current else { return }
                        SavedYes.add(asked.space.id, to: asked.file)
                        next = { if asked.space == .current { OfflinePlay.play(asked.item) } }
                    }
                } else {
                    NavigationStack {
                        EmptyStateView(symbol: "lock.fill", title: KidsGate.shutTitle, message: KidsGate.why(asked.answer, hasPin: false), actionTitle: "Switch profile") {
                            next = { withAnimation(.harbor()) { store.isPicking = true } }
                            question.asked = nil
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .harborBackground()
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { question.asked = nil } } }
                    }
                    .tint(Color.accent)
                }
            }
            .onChange(of: store.generation) { question.asked = nil }
    }
}

struct KidsWorldView: View {
    let franchise: KidsFranchise

    var body: some View {
        ScrollView {
            MetaGrid(reloadKey: franchise.id) { skip in skip == 0 ? try await KidsCatalog.items(of: franchise) : [] }
                .padding(.top, 8).padding(.bottom, 28)
        }
        .harborBackground()
        .navigationTitle(franchise.name).navigationBarTitleDisplayMode(.inline)
    }
}

/// Search that only finds family titles.
struct KidsSearchView: View {
    @State private var text = ""
    @State private var results: [MetaItem] = []
    @State private var searched = ""
    @State private var isSearching = false

    var body: some View {
        ScrollView {
            if !AppSettings.shared.hasTMDB {
                EmptyStateView(symbol: "key", title: "Search isn't ready yet", message: "A grown-up can add a free TMDB key in Settings, Metadata.").frame(minHeight: 420)
            } else if !results.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 104, maximum: 170), spacing: 12, alignment: .top)], spacing: 16) {
                    ForEach(results) { meta in
                        NavigationLink(value: meta) { PosterImage(meta: meta).aspectRatio(2 / 3, contentMode: .fit) }
                            .buttonStyle(.pressScale).accessibilityLabel(meta.name)
                    }
                }
                .padding(.horizontal, Spacing.page).padding(.vertical, 12)
            } else if isSearching {
                ProgressView().padding(.top, 120)
            } else {
                EmptyStateView(symbol: searched.isEmpty ? "magnifyingglass" : "questionmark.circle", title: searched.isEmpty ? "Find something fun" : "Nothing found",
                               message: searched.isEmpty ? "Type the name of a movie or show." : "Try another name.").frame(minHeight: 420)
            }
        }
        .harborBackground()
        .navigationTitle("Search")
        .searchable(text: $text, prompt: "Movies and shows")
        .task(id: text) {
            let wanted = text.trimmingCharacters(in: .whitespaces)
            guard wanted.count >= 2 else { results = []; searched = ""; return }
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            isSearching = true
            let found = await KidsGate.search(wanted)
            guard !Task.isCancelled else { return }
            results = found; searched = wanted; isSearching = false
        }
    }
}

private extension View {
    /// A child's own lists can hold titles from before, or from when they were older: one known to be too old isn't shown.
    /// `ids` gets those that may be. This has to be on something that is always there.
    func keepsShown(_ metas: [MetaItem], in ids: Binding<Set<String>?>) -> some View {
        task(id: [String(KidsGate.age)] + metas.map(\.id)) {
            let found = await KidsGate.shown(metas)
            if !Task.isCancelled { ids.wrappedValue = found }
        }
    }
}

/// The posters of a rail without a heading, for a page that is already called the same.
private struct KidsPosters: View {
    let metas: [MetaItem]
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        let width = Studio.on && typeSize.isAccessibilitySize ? max(118, Studio.largePoster) : 118
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: Spacing.rail) {
                ForEach(metas) { meta in
                    NavigationLink(value: meta) { PosterCard(meta: meta, width: width, showTitle: Studio.on) }
                        .buttonStyle(.pressScale)
                        .metaContextMenu(meta)
                }
            }
            .environment(\.studioCardRoom, .titleAndDetail)
            .padding(.horizontal, Spacing.page)
        }
        .scrollClipDisabled()
    }
}

/// A child's own watchlist and what they watched.
struct KidsLibraryView: View {
    @State private var ids: Set<String>?

    var body: some View {
        let list = LibraryStore.shared.watchlist.map(\.meta), history = LibraryStore.shared.history.prefix(40).map(\.meta)
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.section) {
                if list.isEmpty, history.isEmpty {
                    EmptyStateView(symbol: "bookmark", title: "Nothing here yet", message: "Titles you save and watch show up here.").frame(minHeight: 420)
                } else if let ids {
                    let list = list.filter { ids.contains($0.id) }, history = history.filter { ids.contains($0.id) }
                    if list.isEmpty, history.isEmpty {
                        EmptyStateView(symbol: "bookmark", title: "Nothing in this list is for your age.", message: "").frame(minHeight: 420)
                    }
                    if !list.isEmpty, !history.isEmpty { PosterRail(title: "My list", metas: list) }
                    else if !list.isEmpty { KidsPosters(metas: list) }
                    if !history.isEmpty { PosterRail(title: "Watched", metas: history) }
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 420)
                }
            }
            .padding(.vertical, 12)
        }
        .keepsShown(list + history, in: $ids)
        .harborBackground()
        .navigationTitle("My list")
    }
}
